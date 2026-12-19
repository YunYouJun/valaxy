import type { ResolvedValaxyOptions } from '../types'
import { lstat, readFile, realpath, stat } from 'node:fs/promises'
import matter from '@11ty/gray-matter'
import { isAbsolute, relative, resolve } from 'pathe'
import { glob } from 'tinyglobby'
import { isUnpublishedPage, mergePageExcludes } from '../../shared/page-policy'
import { matterOptions } from '../plugins/markdown/transform/matter'

const safeMatterOptions = {
  ...matterOptions,
  engines: {
    ...matterOptions.engines,
    javascript: () => { throw new Error('Executable frontmatter is not supported by content inspection') },
  },
}

export function parseMatter(source: string) {
  return matter(source, safeMatterOptions)
}

export function inside(root: string, file: string) {
  const path = relative(root, file)
  return path !== '..' && !path.startsWith('../') && !isAbsolute(path)
}

export async function readPage(userRoot: string, path: string) {
  const pagesRoot = resolve(userRoot, 'pages')
  if (isAbsolute(path) || !path.startsWith('pages/') || path.includes('\\') || path.split('/').includes('..') || !path.endsWith('.md'))
    throw new Error('Use a site-relative Markdown path beginning with pages/, without parent directory segments.')
  const file = resolve(userRoot, path)
  const [realRoot, realPages, realFile] = await Promise.all([realpath(userRoot), realpath(pagesRoot), realpath(file)])
  if (!inside(realRoot, realPages) || !inside(realPages, realFile))
    throw new Error('Page must stay inside the project pages directory.')
  const info = await stat(realFile)
  if (!info.isFile() || info.size > 1024 * 1024)
    throw new Error('Only Markdown files up to 1 MiB are supported.')
  return { file, realFile, raw: await readFile(realFile, 'utf8') }
}

/** Local Markdown entries, excluding generated files and symlinked directories. */
export async function listArticlePaths({ userRoot, config }: ResolvedValaxyOptions) {
  const cwd = resolve(userRoot, 'pages')
  if (!(await lstat(cwd).catch(() => undefined))?.isDirectory())
    return []
  const { publishing } = config.siteConfig
  const pages = await glob('**/*.md', {
    cwd,
    followSymbolicLinks: false,
    ignore: ['**/node_modules/**', ...mergePageExcludes(publishing, config.router?.exclude)],
  })
  return pages.sort().filter(page => !isUnpublishedPage(page, publishing)).map(page => `pages/${page}`)
}
