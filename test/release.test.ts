import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { checkReleaseVersions, releaseFiles } from '../scripts/release-check'

const execFileAsync = promisify(execFile)
const releaseScript = resolve('scripts/release.ts')
const tsx = resolve('node_modules/tsx/dist/cli.mjs')

interface ReleaseFixture {
  root: string
  git: (...args: string[]) => Promise<string>
  json: (path: string, value: unknown) => Promise<void>
  release: (...args: string[]) => Promise<{ status: number, stdout: string, stderr: string }>
}

async function git(cwd: string, ...args: string[]) {
  const { stdout } = await execFileAsync('git', args, { cwd, encoding: 'utf8' })
  return stdout.trim()
}

async function release(cwd: string, ...args: string[]) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [tsx, releaseScript, ...args], { cwd, encoding: 'utf8' })
    return { status: 0, stdout, stderr }
  }
  catch (error) {
    const failure = error as Error & { code?: number | string, stdout?: string, stderr?: string }
    return {
      status: typeof failure.code === 'number' ? failure.code : 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? failure.message,
    }
  }
}

async function withReleaseFixture(run: (fixture: ReleaseFixture) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'valaxy-release-test-'))
  const root = join(directory, 'candidate')
  const remote = join(directory, 'remote.git')
  const runGit = (...args: string[]) => git(root, ...args)
  const writeJson = async (path: string, value: unknown) => {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), `${JSON.stringify(value, null, 2)}\n`)
  }
  try {
    await mkdir(root)
    for (const file of releaseFiles) {
      const name = file === 'package.json' ? '@valaxyjs/monorepo' : file.includes('/devtools/') ? '@valaxyjs/devtools' : file.replace(/^packages\//, '').replace(/\/package.json$/, '')
      await writeJson(file, { name, version: '1.0.0-rc.16', private: true, scripts: { 'check:release': 'node -e "process.exit(23)"' } })
    }
    await writeJson('packages/create-valaxy/template-blog/package.json', { dependencies: { 'valaxy': '1.0.0-rc.16', 'valaxy-theme-yun': '1.0.0-rc.16' } })
    await writeFile(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n  - packages/@valaxyjs/*\n')
    await runGit('init', '-b', 'main')
    await runGit('config', 'user.email', 'test@example.invalid')
    await runGit('config', 'user.name', 'Release test')
    await runGit('add', '.')
    await runGit('-c', 'commit.gpgSign=false', 'commit', '-m', 'chore(test): seed release fixture')
    await execFileAsync('git', ['init', '--bare', remote])
    await runGit('remote', 'add', 'origin', remote)
    await runGit('push', 'origin', 'main')
    await run({
      root,
      git: runGit,
      json: writeJson,
      release: (...args: string[]) => release(root, ...args),
    })
  }
  finally {
    await rm(directory, { recursive: true, force: true })
  }
}

describe.concurrent('release preparation and publication', () => {
  it('prepares every coordinated package, scaffold and lockfile without committing or tagging', async () => {
    await withReleaseFixture(async ({ root, git: runGit, release: runRelease }) => {
      const head = await runGit('rev-parse', 'HEAD')
      const result = await runRelease('--prepare', '1.0.0')
      expect(result.status, result.stdout + result.stderr).toBe(0)
      expect(await checkReleaseVersions(root, 'v1.0.0')).toBe('1.0.0')
      expect(await readFile(join(root, 'pnpm-lock.yaml'), 'utf8')).toContain('lockfileVersion')
      expect(await runGit('rev-parse', 'HEAD')).toBe(head)
      expect(await runGit('tag', '--list')).toBe('')
      expect(await runGit('ls-remote', 'origin', 'refs/heads/main')).toContain(head)
    })
  }, 30000)

  it('refreshes stale scaffold versions as part of preparation', async () => {
    await withReleaseFixture(async ({ root, git: runGit, json: writeJson, release: runRelease }) => {
      await writeJson('packages/create-valaxy/template-blog/package.json', { dependencies: { 'valaxy': '0.28.11', 'valaxy-theme-yun': '0.28.11' } })
      await runGit('add', '.')
      await runGit('-c', 'commit.gpgSign=false', 'commit', '-m', 'test(release): seed stale scaffold')
      const result = await runRelease('--prepare', '1.0.0')
      expect(result.status, result.stdout + result.stderr).toBe(0)
      expect(await checkReleaseVersions(root)).toBe('1.0.0')
    })
  }, 30000)

  it('rejects dirty input without changing any version or staging unrelated files', async () => {
    await withReleaseFixture(async ({ root, git: runGit, release: runRelease }) => {
      await writeFile(join(root, 'unrelated.txt'), 'keep me')
      const result = await runRelease('--prepare', '1.0.0')
      expect(result.status).toBe(1)
      expect(result.stdout + result.stderr).toContain('Commit or stash')
      expect(await checkReleaseVersions(root)).toBe('1.0.0-rc.16')
      expect(await runGit('diff', '--cached', '--name-only')).toBe('')
    })
  }, 30000)

  it('rejects mismatched package, scaffold and tag versions', async () => {
    await withReleaseFixture(async ({ root, json: writeJson }) => {
      await expect(checkReleaseVersions(root, 'v1.0.0')).rejects.toThrow('does not match')
      await writeJson('packages/valaxy/package.json', { name: 'valaxy', version: '1.0.0' })
      await expect(checkReleaseVersions(root)).rejects.toThrow('packages/valaxy/package.json')
      await writeJson('packages/valaxy/package.json', { name: 'valaxy', version: '1.0.0-rc.16' })
      await writeJson('packages/create-valaxy/template-blog/package.json', { dependencies: { valaxy: '1.0.0' } })
      await expect(checkReleaseVersions(root)).rejects.toThrow('template-blog requires valaxy')
    })
  }, 30000)

  it('does not create or push a tag when release checks fail', async () => {
    await withReleaseFixture(async ({ git: runGit, release: runRelease }) => {
      const result = await runRelease('--publish')
      expect(result.status).toBe(1)
      expect(result.stdout + result.stderr).toContain('check:release failed')
      expect(await runGit('tag', '--list')).toBe('')
      expect(await runGit('ls-remote', 'origin', 'refs/tags/*')).toBe('')
    })
  }, 30000)

  it('pushes only the checked release tag, leaving unrelated local tags private', async () => {
    await withReleaseFixture(async ({ root, git: runGit, json: writeJson, release: runRelease }) => {
      const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
      pkg.scripts['check:release'] = 'node -e "process.exit(0)"'
      await writeJson('package.json', pkg)
      await runGit('add', '.')
      await runGit('-c', 'commit.gpgSign=false', 'commit', '-m', 'test(release): pass fixture preflight')
      await runGit('push', 'origin', 'main')
      await runGit('tag', 'unrelated-local-tag')
      const result = await runRelease('--publish')
      expect(result.status, result.stdout + result.stderr).toBe(0)
      expect(await runGit('ls-remote', 'origin', 'refs/tags/*')).toContain('refs/tags/v1.0.0-rc.16')
      expect(await runGit('ls-remote', 'origin', 'refs/tags/unrelated-local-tag')).toBe('')
      expect(await runGit('status', '--porcelain')).toBe('')
    })
  }, 30000)

  it('rejects unreviewed branches and local main that differs from origin', async () => {
    await withReleaseFixture(async ({ root, git: runGit, release: runRelease }) => {
      await runGit('switch', '-c', 'candidate')
      const branchResult = await runRelease('--publish')
      expect(branchResult.status).toBe(1)
      expect(branchResult.stdout + branchResult.stderr).toContain('reviewed main branch')
      await runGit('switch', 'main')
      await writeFile(join(root, 'notes.md'), 'pending review')
      await runGit('add', '.')
      await runGit('-c', 'commit.gpgSign=false', 'commit', '-m', 'docs(release): add candidate notes')
      const result = await runRelease('--publish')
      expect(result.status).toBe(1)
      expect(result.stdout + result.stderr).toContain('must match origin/main')
      expect(await runGit('tag', '--list')).toBe('')
    })
  }, 30000)
})
