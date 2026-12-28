import type { AddressInfo } from 'node:net'
import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { runInNewContext } from 'node:vm'
import { load } from 'js-yaml'
import { describe, expect, it, vi } from 'vitest'

const workflow = load(readFileSync(new URL('../.github/workflows/demo.yml', import.meta.url), 'utf8')) as {
  jobs: { build: { steps: { id?: string, run?: string, with?: { script?: string } }[] } }
}
const upload = workflow.jobs.build.steps.find(step => step.id === 'netlify')!.run!
const report = workflow.jobs.build.steps.find(step => step.with?.script)!.with!.script!
const preview = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/42/merge' }
const production = { GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main' }
const ready = { id: 'demo', state: 'ready', draft: true, deploy_ssl_url: 'https://preview.example', ssl_url: 'https://live.example' }
const site = { published_deploy: { id: 'live' } }

// Run the actual workflow with zip, curl and jq. Only the API origin and delays are local doubles.
async function deploy(responses: (number | object)[], env: Record<string, string> = preview) {
  const requests: { method?: string, url: URL, zip: boolean }[] = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req)
      chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const zip = req.headers['content-type'] === 'application/zip' && body.includes('index.html')
    requests.push({ method: req.method, url: new URL(req.url!, 'http://localhost'), zip })
    const result = responses.shift() ?? 400
    res.writeHead(typeof result === 'number' ? result : 200, { 'x-nf-request-id': 'test-id' })
    res.end(typeof result === 'number' ? 'private error details' : JSON.stringify(result))
  })
  const root = mkdtempSync(join(tmpdir(), 'valaxy-netlify-'))
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'https://api.netlify.com'
    expect(upload).toContain(origin)
    const script = upload.replaceAll(origin, `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    const dist = join(root, 'demo/yun/dist')
    const output = join(root, 'outputs')
    const temp = join(root, 'tmp')
    mkdirSync(dist, { recursive: true })
    mkdirSync(temp)
    writeFileSync(join(dist, 'index.html'), 'Yun')
    writeFileSync(output, '')
    const result = await promisify(execFile)('bash', ['-eo', 'pipefail', '-c', `sleep() { :; }\n${script}`], {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        TMPDIR: temp,
        GITHUB_OUTPUT: output,
        NETLIFY_AUTH_TOKEN: 'fake-token',
        NETLIFY_SITE_ID: 'example',
        ...env,
      },
    }).then(() => 'success', error => error.stderr as string)
    expect(readdirSync(temp)).toEqual([])
    return { requests, result, output: readFileSync(output, 'utf8') }
  }
  finally {
    server.close()
    rmSync(root, { recursive: true, force: true })
  }
}

describe.skipIf(process.platform === 'win32')('deploy the Yun demo to Netlify', () => {
  it('retries rejected draft ZIPs, then polls the accepted deploy without uploading again', async () => {
    const { result, requests, output } = await deploy([422, 422, { id: 'demo', state: 'processing' }, ready, site])
    expect(result).toBe('success')
    expect(requests.map(({ method, url, zip }) => [method, url.pathname, url.searchParams.get('draft'), zip])).toEqual([
      ...Array.from({ length: 3 }, () => ['POST', '/api/v1/sites/example/deploys', 'true', true]),
      ['GET', '/api/v1/deploys/demo', null, false],
      ['GET', '/api/v1/sites/example', null, false],
    ])
    expect(output).toBe('deploy-url=https://preview.example\n')
  })

  it('checks the published deployment when Netlify omits the draft field', async () => {
    const response = { ...ready, draft: undefined }
    const separate = await deploy([response, site])
    expect(separate.result).toBe('success')
    expect(separate.output).toBe('deploy-url=https://preview.example\n')
    for (const state of [{ published_deploy: { id: ready.id } }, { published_deploy: null }]) {
      const failed = await deploy([response, state])
      expect(failed.result).not.toBe('success')
      expect(failed.output).toBe('')
    }
  })

  it('stops after three 422s and logs the request ID without response bodies', async () => {
    const { requests, result, output } = await deploy([422, 422, 422, ready])
    expect(requests).toHaveLength(3)
    expect(result).toContain('HTTP 422 (attempt 3, request test-id)')
    expect(result).not.toContain('private error details')
    expect(output).toBe('')
  })

  it('does not retry authentication failures, rejected deploys or non-draft responses', async () => {
    for (const response of [401, { ...ready, state: 'rejected' }, { ...ready, draft: false }]) {
      const { requests, result, output } = await deploy([response, ready])
      expect(requests).toHaveLength(1)
      expect(result).not.toBe('success')
      expect(output).toBe('')
    }
  })

  it('keeps production limited to main and never replays a production upload', async () => {
    const { requests, result, output } = await deploy([{ ...ready, draft: false }], production)
    expect(result).toBe('success')
    expect(requests[0].url.searchParams.has('draft')).toBe(false)
    expect(output).toContain('production-url=https://live.example')
    const failure = await deploy([422, ready], production)
    expect(failure.requests).toHaveLength(1)
    expect(failure.result).toContain('HTTP 422')
    expect(failure.output).toBe('')
    const other = await deploy([], { ...production, GITHUB_REF: 'refs/heads/other' })
    expect(other.requests).toHaveLength(0)
    expect(other.result).not.toBe('success')
  })

  it('skips previews without credentials but fails a production deploy without them', async () => {
    const skipped = await deploy([], { ...preview, NETLIFY_AUTH_TOKEN: '' })
    expect(skipped).toEqual({ requests: [], result: 'success', output: '' })
    const missing = await deploy([], { ...production, NETLIFY_AUTH_TOKEN: '' })
    expect(missing.requests).toHaveLength(0)
    expect(missing.result).toContain('Missing NETLIFY_AUTH_TOKEN')
  })
})

it('reports the preview on the PR head and only updates the bot’s own preview comment', async () => {
  const repos = {
    createDeployment: vi.fn().mockResolvedValue({ data: { id: 5 } }),
    createDeploymentStatus: vi.fn(),
    createCommitComment: vi.fn(),
    createCommitStatus: vi.fn(),
  }
  const issues = { listComments: vi.fn(), updateComment: vi.fn(), createComment: vi.fn() }
  const body = '<!-- valaxy-yun-netlify-preview -->'
  const paginate = async () => [
    { id: 1, user: { login: 'contributor' }, body },
    { id: 2, user: { login: 'github-actions[bot]' }, body },
  ]
  const warning = vi.fn()
  await runInNewContext(`(async () => { ${report} })()`, {
    github: { rest: { issues, repos }, paginate },
    context: { sha: 'merge', payload: { pull_request: { number: 42, head: { sha: 'head' } } } },
    process: { env: { DEPLOY_URL: ready.deploy_ssl_url } },
    core: { warning },
  })
  expect(warning).not.toHaveBeenCalled()
  expect(repos.createDeployment).toHaveBeenCalledWith(expect.objectContaining({ ref: 'head', environment: 'pull request' }))
  expect(repos.createCommitStatus).toHaveBeenCalledWith(expect.objectContaining({ sha: 'head', target_url: ready.deploy_ssl_url }))
  expect(repos.createCommitComment).toHaveBeenCalledWith(expect.objectContaining({ commit_sha: 'head' }))
  expect(issues.updateComment).toHaveBeenCalledWith(expect.objectContaining({ comment_id: 2, body: expect.stringContaining(ready.deploy_ssl_url) }))
  expect(issues.createComment).not.toHaveBeenCalled()
})
