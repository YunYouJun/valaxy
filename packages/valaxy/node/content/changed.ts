import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Keep paths relative to this site even when it lives under a monorepo. */
export async function changedFiles(cwd: string, base?: string) {
  async function git(...args: string[]) {
    const { stdout } = await run('git', args, { cwd, maxBuffer: 16 * 1024 * 1024 })
    return stdout
  }

  const files = new Set<string>()
  if (base === undefined) {
    // Porcelain v1 always uses repo-relative names. Disabling rename detection
    // keeps both the deleted and added paths, including on an unborn branch.
    const prefix = (await git('rev-parse', '--show-prefix')).replace(/\r?\n$/, '')
    const status = await git('status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', '.')
    for (const record of status.split('\0')) {
      if (record && record.slice(3).startsWith(prefix))
        files.add(record.slice(3 + prefix.length))
    }
  }
  else {
    const commit = (await git('rev-parse', '--verify', '--end-of-options', `${base}^{commit}`)).trim()
    const tracked = await git('diff', '--relative', '--name-only', '--no-renames', '-z', commit, '--', '.')
    const untracked = await git('ls-files', '--others', '--exclude-standard', '-z', '--', '.')
    for (const file of (tracked + untracked).split('\0')) {
      if (file)
        files.add(file)
    }
  }
  return [...files].sort()
}
