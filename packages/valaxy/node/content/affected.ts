import type { ComponentsPluginAPI } from '../plugins/components'
import type { ResolvedValaxyOptions } from '../types'
import type { AffectedPage, AffectedReference } from './types'
import { existsSync } from 'node:fs'
import { slash } from '@antfu/utils'
import { isAbsolute, resolve } from 'pathe'
import { realpathPrefix } from '../plugins/components/options'
import { pascalCase } from '../plugins/components/utils'
import { resolveMarkdownIncludes } from '../plugins/markdown/utils/processInclude'
import { listArticlePaths, parseMatter, readPage } from './source'

/** Match only physical declarations. Display paths and line numbers, never article text. */
export async function findAffectedPages(options: ResolvedValaxyOptions, input: string | string[], registry: ComponentsPluginAPI['getComponentNameMap']) {
  const single = typeof input === 'string'
  if (single && (!input || isAbsolute(input) || input.includes('\\')))
    throw new Error('Use a site-relative path with forward slashes for --affected.')
  const { userRoot, config } = options
  const targets = new Map<string, string>()
  const components = new Map<string, string>()
  const fallback: string[] = []
  for (const path of single ? [input] : input) {
    const target = resolve(userRoot, path)
    targets.set(target, path)
    if (!target.endsWith('.vue'))
      continue
    const source = config.vite?.resolve?.preserveSymlinks ? target : slash(realpathPrefix(target))
    components.set(source, path)
    // A removed component can no longer be identified from the live registry.
    if (!single && !existsSync(target))
      fallback.push(path)
  }
  const names = new Map<string, string>()
  if (components.size) {
    for (const [name, info] of Object.entries(registry())) {
      const path = components.get(info.from)
      if (path)
        names.set(name, path)
    }
    if (single && !names.size)
      throw new Error('No registered component at that path. Check the current source with inspect --components --json.')
  }
  const pages: AffectedPage[] = []
  const skipped: string[] = []
  if (!targets.size)
    return { pages, skipped, fallback }
  const vueParser = names.size ? await import('./vue') : undefined
  const reason = (target: string) => single ? {} : { target }
  for (const path of await listArticlePaths(options)) {
    const references: AffectedReference[] = []
    if (targets.has(resolve(userRoot, path)))
      references.push({ kind: 'entry', file: path, line: 1, ...reason(path) })
    try {
      const { raw, file } = await readPage(userRoot, path)
      if (raw.includes('@include:') || vueParser) {
        const { content } = parseMatter(raw)
        const offset = raw.slice(0, raw.length - content.length).split('\n').length - 1
        const expanded = resolveMarkdownIncludes(userRoot, content, file, offset, (dependency, origin) => {
          const match = targets.get(dependency)
          if (match)
            references.push({ kind: 'include', ...origin, ...reason(match) })
        })
        if (vueParser) {
          const { nodes, local, demos } = await vueParser.parseVueUsage(expanded.code, registry)
          for (const node of nodes) {
            const name = pascalCase(node.tag)
            const match = names.get(name)
            if (!match || local.has(name))
              continue
            const row = node.loc.start.line - 1
            const origin = expanded.origins[row] ?? { file: path, line: offset + row + 1 }
            references.push({ kind: demos.has(row) ? 'demo' : 'tag', ...origin, ...reason(match) })
          }
        }
      }
    }
    catch {
      skipped.push(path)
      continue
    }
    if (references.length || fallback.length)
      pages.push({ path, references })
  }
  return { pages, skipped, fallback }
}
