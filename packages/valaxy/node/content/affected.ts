import type { ComponentsPluginAPI } from '../plugins/components'
import type { ResolvedValaxyOptions } from '../types'
import type { AffectedPage, AffectedReference } from './types'
import { slash } from '@antfu/utils'
import { isAbsolute, relative, resolve } from 'pathe'
import { realpathPrefix } from '../plugins/components/options'
import { pascalCase } from '../plugins/components/utils'
import { resolveMarkdownIncludes } from '../plugins/markdown/utils/processInclude'
import { listArticlePaths, parseMatter, readPage } from './source'

/** Match only physical declarations. Display paths and line numbers, never article text. */
export async function findAffectedPages(options: ResolvedValaxyOptions, input: string, registry: ComponentsPluginAPI['getComponentNameMap']) {
  if (!input || isAbsolute(input) || input.includes('\\'))
    throw new Error('Use a site-relative path with forward slashes for --affected.')
  const { userRoot, config } = options
  const target = resolve(userRoot, input)
  const affected = relative(userRoot, target)
  const pages: AffectedPage[] = []
  const skipped: string[] = []
  const vue = target.endsWith('.vue')
  const componentPath = vue && !config.vite?.resolve?.preserveSymlinks ? slash(realpathPrefix(target)) : target
  const names = new Set(vue
    ? Object.entries(registry()).filter(([, info]) => info.from === componentPath).map(([name]) => name)
    : [])
  if (vue && !names.size)
    throw new Error('No registered component at that path. Check the current source with inspect --components --json.')

  const vueParser = vue ? await import('./vue') : undefined
  for (const path of await listArticlePaths(options)) {
    const references: AffectedReference[] = []
    if (path === affected)
      references.push({ kind: 'entry', file: path, line: 1 })
    try {
      const { raw, file } = await readPage(userRoot, path)
      if (raw.includes('@include:') || vue) {
        const { content } = parseMatter(raw)
        const offset = raw.slice(0, raw.length - content.length).split('\n').length - 1
        const expanded = resolveMarkdownIncludes(userRoot, content, file, offset, (dependency, origin) => {
          if (dependency === target)
            references.push({ kind: 'include', ...origin })
        })
        if (vueParser) {
          const { nodes, local, demos } = await vueParser.parseVueUsage(expanded.code, registry)
          for (const node of nodes) {
            const name = pascalCase(node.tag)
            if (!names.has(name) || local.has(name))
              continue
            const row = node.loc.start.line - 1
            const origin = expanded.origins[row] ?? { file: path, line: offset + row + 1 }
            references.push({ kind: demos.has(row) ? 'demo' : 'tag', ...origin })
          }
        }
      }
    }
    catch {
      skipped.push(path)
      continue
    }
    if (references.length)
      pages.push({ path, references })
  }
  return { affected, pages, skipped }
}
