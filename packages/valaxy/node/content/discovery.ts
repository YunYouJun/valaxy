import type { ResolvedValaxyOptions } from '../types'
import { listArticlePaths } from './source'

export const inspectTargets = ['schema', 'collections', 'capabilities', 'file', 'affected', 'components', 'component'] as const

const text = { type: 'string' }
const flag = { type: 'boolean' }
const date = { type: 'string', description: 'ISO date or date-time' }
const list = { type: 'array', items: text }

// A portable authoring subset. Site and theme fields must survive round trips.
export const frontmatterSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: true,
  properties: {
    title: { anyOf: [text, { type: 'object', minProperties: 1, additionalProperties: text }] },
    description: text,
    date,
    updated: date,
    lang: text,
    layout: { anyOf: [text, { const: false }] },
    cover: text,
    tags: { anyOf: [text, list] },
    categories: { anyOf: [text, { type: 'array', items: { anyOf: [text, list] } }] },
    draft: flag,
    hide: { enum: [false, true, 'index'] },
    toc: flag,
    comment: flag,
  },
}

export function contentCapabilities({ config }: ResolvedValaxyOptions) {
  const { lang, languages, publishing } = config.siteConfig
  return {
    format: 'markdown',
    frontmatter: 'yaml',
    revision: 'sha256',
    lang,
    languages,
    publishing: { drafts: publishing.drafts, underscore: publishing.underscore, readme: publishing.readme },
    inspect: inspectTargets,
    check: ['file', 'affected', 'changed', 'vue', 'fix-dry-run', 'fix', 'runtime'],
  }
}

/** Group physical sources once. Collection index.ts files are never imported. */
export async function contentCollections(options: ResolvedValaxyOptions) {
  const groups = new Map<string, string[]>([['pages', []], ['posts', []]])
  for (const file of await listArticlePaths(options)) {
    const [, dir, key, child] = file.split('/')
    const name = dir === 'posts' ? 'posts' : dir === 'collections' && child ? `collections/${key}` : 'pages'
    const files = groups.get(name) ?? []
    files.push(file)
    groups.set(name, files)
  }
  return Array.from(groups, ([name, files]) => ({ name, path: name === 'pages' ? 'pages' : `pages/${name}`, files }))
}

/** Reuse the running site's resolved options for a single v1 discovery snapshot. */
export async function discoverContent(options: ResolvedValaxyOptions) {
  return {
    version: 1 as const,
    capabilities: contentCapabilities(options),
    schema: frontmatterSchema,
    collections: await contentCollections(options),
  }
}
