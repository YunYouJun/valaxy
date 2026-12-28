import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { load } from 'js-yaml'
import { describe, expect, it } from 'vitest'

const workflowsDir = new URL('../.github/workflows/', import.meta.url)
const sources = Object.fromEntries(readdirSync(workflowsDir)
  .filter(filename => filename.endsWith('.yml'))
  .map(filename => [filename, readFileSync(new URL(filename, workflowsDir), 'utf8')]))

interface Workflow {
  on: Record<string, { inputs?: Record<string, { required: boolean, type: string }>, tags?: string[] }>
  jobs: Record<string, {
    uses?: string
    secrets?: string
    environment?: string
    if?: string
    needs?: string
    concurrency?: { group: string, queue: string }
    permissions: Record<string, string>
    steps: {
      'id'?: string
      'if'?: string
      'run'?: string
      'env'?: Record<string, string>
      'with'?: Record<string, unknown>
      'working-directory'?: string
    }[]
  }>
}

const release = load(sources['release.yml']) as Workflow
const mirrors = load(sources['edgeone.yml']) as Workflow
const mirrorJob = mirrors.jobs['deploy-mirrors']
const legacyAddon = load(sources['release-addon.yml']) as Workflow
const addonDirectory = /^\$\{\{\s*steps\.addon\.outputs\.dir\s*\}\}$/

function runEdgeOneDeployScript(fakePnpmBody: string, servedVersion = '1.7.1') {
  const upload = mirrorJob.steps.find(step => step.run?.includes('makers deploy'))!
  const tempDir = mkdtempSync(join(tmpdir(), 'valaxy-edgeone-retry-'))
  const binDir = join(tempDir, 'bin')
  const callLogPath = join(tempDir, 'calls.log')

  try {
    mkdirSync(join(tempDir, 'docs', 'dist'), { recursive: true })
    mkdirSync(join(tempDir, 'demo', 'yun', 'dist'), { recursive: true })
    mkdirSync(binDir, { recursive: true })

    writeFileSync(join(binDir, 'curl'), `#!/bin/bash
echo '<meta name="generator" content="Valaxy ${servedVersion}">'
`, { mode: 0o755 })
    writeFileSync(join(binDir, 'sleep'), '#!/bin/bash\nexit 0', { mode: 0o755 })
    writeFileSync(join(tempDir, 'fetch.cjs'), `global.fetch = async () => ({
      status: 522,
      json: async () => ({ Code: -1, Message: 'private error details' }),
    })`)
    const fakePnpmPath = join(binDir, 'pnpm')
    writeFileSync(fakePnpmPath, `#!/usr/bin/env bash
set -euo pipefail
name=""
prev=""
for arg in "$@"; do
  if [[ "$prev" == "--name" ]]; then
    name="$arg"
    break
  fi
  prev="$arg"
done
printf '%s\\n' "$name" >> "$CALL_LOG"
count=$(grep -cFx -- "$name" "$CALL_LOG" || true)
${fakePnpmBody}
`, 'utf8')
    chmodSync(fakePnpmPath, 0o755)

    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', upload.run!], {
      cwd: tempDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        CALL_LOG: callLogPath,
        NODE_OPTIONS: `--require="${join(tempDir, 'fetch.cjs')}"`,
        EDGEONE_PAGES_API_TOKEN: 'test-token',
        RELEASE_TAG: 'v1.7.1',
        EDGEONE_DEPLOY_RETRY_DELAY: '0',
        EDGEONE_DEPLOY_MAX_ATTEMPTS: '3',
      },
    })

    const calls = readFileSync(callLogPath, 'utf8').trim().split('\n').filter(Boolean)
    return { result, calls }
  }
  finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

describe('npm release workflows', () => {
  it('keeps both trusted publisher entry points OIDC-only with frozen dependencies', () => {
    const publishingWorkflows = Object.keys(sources).filter(filename => sources[filename].includes('pnpm publish'))
    expect(publishingWorkflows.sort()).toEqual(['release-addon.yml', 'release.yml'])

    for (const filename of publishingWorkflows) {
      expect(sources[filename]).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN/)
      const workflow = load(sources[filename]) as Workflow
      const publishers = Object.entries(workflow.jobs)
        .filter(([, job]) => job.steps?.some(step => /^\s*pnpm [^\n]*\bpublish --access public\b/m.test(step.run ?? '')))
      expect(publishers.map(([name]) => name).sort()).toEqual(
        filename === 'release.yml' ? ['release', 'release-addon'] : ['release-addon'],
      )
      for (const [, job] of publishers) {
        expect(job.permissions['id-token']).toBe('write')
        expect(job.steps.some(step => step.run === 'pnpm install --frozen-lockfile')).toBe(true)
      }
    }
  })

  it('retains separate coordinated and standalone publication jobs', () => {
    expect(release.on).toHaveProperty('push')
    expect(release.on.workflow_dispatch.inputs?.addon).toMatchObject({ required: true, type: 'string' })
    expect(release.jobs['release-addon'].steps).toContainEqual(expect.objectContaining({
      'working-directory': expect.stringMatching(addonDirectory),
      'run': 'pnpm publish --access public --no-git-checks',
    }))
  })

  it('uploads the exact published release to EdgeOne after successful publication', () => {
    expect(release.on.push.tags).toEqual(['v*'])
    expect(release.jobs.release.if).toBe('startsWith(github.ref, \'refs/tags/\')')
    const job = release.jobs['deploy-mirrors']
    expect(job.needs).toBe('release')
    expect(job.if).toBe('github.repository == \'YunYouJun/valaxy\'')
    expect(job.permissions).toEqual({ contents: 'read' })
    expect(job.uses).toBe('./.github/workflows/edgeone.yml')
    expect(job.secrets).toBe('inherit')
    expect(mirrors.on).toHaveProperty('workflow_call')
    expect(mirrors.on.workflow_dispatch.inputs?.version).toMatchObject({ required: true, type: 'string' })
    const build = mirrors.jobs['build-mirrors']
    expect(build.environment).toBeUndefined()
    expect(build.steps.some(step => step.run?.includes('pnpm docs:build'))).toBe(true)
    expect(mirrorJob.steps.some(step => step.run?.includes('pnpm docs:build'))).toBe(false)
    expect(mirrorJob.needs).toBe('build-mirrors')
    expect(mirrorJob.steps.find(step => step.id === 'verify')).toEqual(build.steps.find(step => step.id === 'verify'))
    expect(build.if).toContain('github.ref == \'refs/heads/main\'')
    expect(mirrorJob.environment).toBe('edgeone-production')
    expect(mirrorJob.concurrency).toEqual({ group: 'edgeone-production', queue: 'max' })
    expect(mirrorJob.steps).toContainEqual(expect.objectContaining({
      with: { 'ref': expect.stringMatching(/^\$\{\{ github\.sha \}\}$/), 'fetch-depth': 0, 'persist-credentials': false },
    }))
    const upload = mirrorJob.steps.find(step => step.run?.includes('makers deploy'))!
    expect(upload.if).toBe('steps.verify.outputs.deploy == \'true\'')
    expect(upload.env?.EDGEONE_PAGES_API_TOKEN).toMatch(/^\$\{\{ secrets\.EDGEONE_PAGES_API_TOKEN \}\}$/)
    expect(upload.run).toContain('deploy docs/dist yunyoujun-valaxy-upload')
    expect(upload.run).toContain('deploy demo/yun/dist yunyoujun-valaxy-yun-upload')
  })

  it('preserves the legacy identity with a manual-only, validated addon input', () => {
    expect(Object.keys(legacyAddon.on)).toEqual(['workflow_dispatch'])
    expect(legacyAddon.on.workflow_dispatch.inputs?.addon).toMatchObject({ required: true, type: 'string' })
    const job = legacyAddon.jobs['release-addon']
    expect(job.environment).toBeUndefined()
    const resolver = job.steps.find(step => step.id === 'addon')!
    expect(resolver.env?.ADDON_INPUT).toMatch(/^\$\{\{\s*inputs\.addon\s*\}\}$/)
    // A name allowlist keeps the manually selected directory inside packages.
    expect(resolver.run).toContain('=~ ^[a-z0-9]+([a-z0-9-]*[a-z0-9])?$')
    expect(resolver.run).toContain('exit 1')
    expect(job.steps).toContainEqual(expect.objectContaining({
      'working-directory': expect.stringMatching(addonDirectory),
      'run': 'pnpm publish --access public --no-git-checks',
    }))
  })

  it.skipIf(process.platform === 'win32').each([
    ['true', 'false', '', 0, 'deploy=true'],
    ['true', 'true', '', 0, 'deploy=false'],
    ['false', 'false', '', 1, ''],
    ['true', 'error', '', 1, ''],
    ['true', 'true', '1.7.1', 0, 'deploy=true'],
    ['true', 'false', 'v1.7.1', 0, 'deploy=true'],
    ['false', 'false', '1.7.1', 1, ''],
    ['true', 'false', 'main', 1, ''],
  ] as const)('verifies mirror releases (current=%s, successor=%s, input=%s)', (current, successor, version, status, output) => {
    const script = mirrorJob.steps.find(step => step.id === 'verify')!.run!
    const cwd = mkdtempSync(join(tmpdir(), 'valaxy-mirror-gate-'))
    try {
      const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd })
      git('init', '--quiet')
      git('commit', '--allow-empty', '-qm', 'first')
      git('tag', 'v1.7.1')
      git('commit', '--allow-empty', '-qm', 'second')
      git('tag', 'v2')
      const sha = git('rev-parse', 'HEAD').toString().trim()
      if (!version)
        git('checkout', '--quiet', '--detach', 'v1.7.1')

      writeFileSync(join(cwd, 'gh'), `#!/usr/bin/env bash
[[ "$1 $2" == "api graphql" ]] || exit 1
for arg in "$@"; do
  case "$arg" in
    tag=v1.7.1) echo "$CURRENT"; exit 0 ;;
    tag=v2) [[ "$SUCCESSOR" != error ]] || exit 1; echo "$SUCCESSOR"; exit 0 ;;
  esac
done
exit 1
`, { mode: 0o755 })
      const out = join(cwd, 'output')
      writeFileSync(out, '')
      const result = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
        cwd,
        env: {
          ...process.env,
          PATH: `${cwd}:${process.env.PATH}`,
          GITHUB_REPOSITORY: 'owner/repo',
          GITHUB_REPOSITORY_OWNER: 'owner',
          GITHUB_EVENT_NAME: version ? 'workflow_dispatch' : 'push',
          GITHUB_SHA: sha,
          GITHUB_ENV: join(cwd, 'env'),
          GITHUB_OUTPUT: out,
          RELEASE_TAG: version ? 'main' : 'v1.7.1',
          VERSION: version,
          CURRENT: current,
          SUCCESSOR: successor,
        },
      })
      expect(result.status).toBe(status)
      expect(readFileSync(out, 'utf8').trim()).toBe(output)
      if (version && !status) {
        expect(git('rev-parse', 'HEAD')).toEqual(git('rev-parse', 'v1.7.1'))
        expect(readFileSync(join(cwd, 'env'), 'utf8').trim()).toBe('RELEASE_TAG=v1.7.1')
      }
    }
    finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('checks versions, quality and audit before coordinated publication', () => {
    const steps = release.jobs.release.steps
    const check = steps.findIndex(step => step.run === 'pnpm run check:release')
    const publish = steps.findIndex(step => step.run?.includes('PACKAGES=('))
    expect(check).toBeGreaterThan(steps.findIndex(step => step.run === 'pnpm install --frozen-lockfile'))
    expect(publish).toBeGreaterThan(check)
  })

  it('validates addon inputs before installing dependencies', () => {
    const steps = release.jobs['release-addon'].steps
    const resolverIndex = steps.findIndex(step => step.id === 'addon')
    expect(resolverIndex).toBeGreaterThanOrEqual(0)
    expect(steps.findIndex(step => step.run === 'pnpm install --frozen-lockfile')).toBeGreaterThan(resolverIndex)
  })

  it.skipIf(process.platform === 'win32').each([
    ['workflow_dispatch', 'meting', ''],
    ['push', '', 'release(addon-meting): publish'],
  ])('rejects Meting in release.yml for %s', (event, addon, commit) => {
    const run = release.jobs['release-addon'].steps.find(step => step.id === 'addon')!.run!
    const result = spawnSync('bash', ['-e', '-c', run], {
      cwd: new URL('../', import.meta.url),
      encoding: 'utf8',
      env: {
        ...process.env,
        EVENT_NAME: event,
        ADDON_INPUT: addon,
        COMMIT_MSG: commit,
        GITHUB_OUTPUT: '/dev/null',
      },
    })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('::error::Meting must use the Release Addon workflow (release-addon.yml).')
  })

  it.skipIf(process.platform === 'win32')('retries transient EdgeOne 522 errors and redacts query strings', () => {
    const { result, calls } = runEdgeOneDeployScript(`
if [[ "$name" == "yunyoujun-valaxy-yun-upload" && "$count" -eq 1 ]]; then
  echo "Deploy URL: https://example.edgeone.cool?token=secret123"
  echo "API request failed (522):"
  exit 1
fi
echo "Deploy URL: https://example.edgeone.cool?token=secret123"
echo '{"status":"success"}'
`)
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(0)
    expect(calls.filter(c => c === 'yunyoujun-valaxy-upload')).toHaveLength(1)
    expect(calls.filter(c => c === 'yunyoujun-valaxy-yun-upload')).toHaveLength(2)
    expect(result.stdout).toContain('[query omitted]')
    expect(result.stdout).not.toContain('secret123')
    expect(result.stdout).toContain('::warning::Transient EdgeOne API failure')
  })

  it.skipIf(process.platform === 'win32')('retries an ambiguous EdgeOne token probe failure', () => {
    const { result, calls } = runEdgeOneDeployScript(`
if [[ "$count" -eq 1 ]]; then
  echo "Invalid EDGEONE_PAGES_API_TOKEN. Please provide a valid API token."
  exit 1
fi
`)
    expect(result.status).toBe(0)
    expect(calls).toHaveLength(4)
  })

  it.skipIf(process.platform === 'win32')('accepts a post-deploy 522 only when production serves the release', () => {
    const timeout = 'echo "Deploy Success"; echo "API request failed (522)"; exit 1'
    const { result, calls } = runEdgeOneDeployScript(timeout)
    expect(result.status).toBe(0)
    expect(calls).toHaveLength(2)
    expect(runEdgeOneDeployScript(timeout, '1.7.10').result.status).toBe(1)
  })

  it.skipIf(process.platform === 'win32')('reports only HTTP and API codes after repeated token probe failures', () => {
    const { result, calls } = runEdgeOneDeployScript('echo "Invalid EDGEONE_PAGES_API_TOKEN."; exit 1')
    expect(result.status).toBe(1)
    expect(calls).toHaveLength(3)
    expect(result.stderr).toContain('HTTP 522 API code -1')
    expect(result.stderr).not.toMatch(/test-token|private error details/)
  })

  it.skipIf(process.platform === 'win32')('fails fast on non-transient EdgeOne errors', () => {
    const { result, calls } = runEdgeOneDeployScript(`
echo "API request failed (401): Unauthorized"
exit 1
`)
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(1)
    expect(calls).toHaveLength(1)
  })

  it.skipIf(process.platform === 'win32')('fails after exhausting retries on persistent 522 errors', () => {
    const { result, calls } = runEdgeOneDeployScript(`
echo "API request failed (522):"
exit 1
`)
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(1)
    expect(calls).toHaveLength(3)
  })
})
