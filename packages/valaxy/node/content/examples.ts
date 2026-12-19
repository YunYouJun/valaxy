import type { ComponentsPluginAPI } from '../plugins/components'
import type { ResolvedValaxyOptions } from '../types'
import { lstat } from 'node:fs/promises'
import { resolve } from 'pathe'
import { glob } from 'tinyglobby'
import { isUnpublishedPage, mergePageExcludes } from '../../shared/page-policy'
import { pascalCase } from '../plugins/components/utils'
import { parseMatter, readPage } from './source'
import { parseVueUsage } from './vue'

interface ComponentExample {
  path: string
  line: number
  kind: 'tag' | 'demo'
  source: string
}

const maxExamples = 5
const maxLength = 600

// Only local authored Markdown. Never expand includes, run loaders or expose
// generated sources while looking up a component API.
export async function findComponentExamples(options: ResolvedValaxyOptions, name: string, registry: ComponentsPluginAPI['getComponentNameMap']) {
  const { userRoot, config } = options
  const { publishing, frontmatter } = config.siteConfig
  const cwd = resolve(userRoot, 'pages')
  const examples: ComponentExample[] = []
  if (!(await lstat(cwd).catch(() => undefined))?.isDirectory())
    return examples
  const pages = await glob('**/*.md', {
    cwd,
    followSymbolicLinks: false,
    ignore: ['**/node_modules/**', ...mergePageExcludes(publishing, config.router?.exclude)],
  })
  for (const page of pages.sort()) {
    if (isUnpublishedPage(page, publishing))
      continue
    const path = `pages/${page}`
    let article
    try {
      const { raw } = await readPage(userRoot, path)
      if (!raw.includes('<') && !raw.includes('demo'))
        continue
      const { data, content } = parseMatter(raw)
      const fm = { ...frontmatter, ...data }
      if (fm.draft || fm.hide || fm.password || fm.gallery_password || fm.encrypt || fm.search === false || content.includes('valaxy-encrypt-start:'))
        continue

      const offset = raw.slice(0, raw.length - content.length).split('\n').length - 1
      article = { offset, ...await parseVueUsage(content, registry) }
    }
    catch {
      // A malformed or unreadable article must not prevent component inspection.
      continue
    }
    const { offset, nodes, local, unmapped, demos, originals } = article
    if (local.has(name))
      continue
    for (const node of nodes) {
      if (pascalCase(node.tag) !== name)
        continue
      const { start, end } = node.loc
      const row = start.line - 1
      const demo = demos.get(row)
      if (unmapped.has(row) || unmapped.has(end.line - 1) || end.offset - start.offset > maxLength)
        continue
      // Vue parses a masked template. Recover slot text from the original lines.
      const lines = originals.slice(row, end.line)
      if (!lines.length)
        continue
      lines[lines.length - 1] = lines[lines.length - 1].slice(0, end.column - 1)
      const source = demo ?? lines.join('\n').slice(start.column - 1)
      if (source.length > maxLength || examples.some(example => example.source === source))
        continue
      if (!demo && (!source.startsWith(`<${node.tag}`) || !(source.endsWith('/>') || source.endsWith(`</${node.tag}>`))))
        continue
      examples.push({ path, line: offset + start.line, kind: demo ? 'demo' : 'tag', source })
      if (examples.length === maxExamples)
        return examples
    }
  }
  return examples
}
