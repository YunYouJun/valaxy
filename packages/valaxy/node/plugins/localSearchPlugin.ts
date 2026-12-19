/**
 * Local search powered by MiniSearch
 * @see https://github.com/vuejs/vitepress/blob/main/src/node/plugins/localSearchPlugin.ts
 */

import type { Plugin, ViteDevServer } from 'vite'
import type { ResolvedValaxyOptions } from '../types'
import type { MarkdownBase } from './markdown/base'
import type { MarkdownEnv } from './markdown/env'
import path from 'node:path'
import process from 'node:process'
import matter from '@11ty/gray-matter'
import { slash } from '@antfu/utils'
import _debug from 'debug'
import fs from 'fs-extra'
import MiniSearch from 'minisearch'
import pMap from 'p-map'
import { isUnpublishedPage } from '../../shared/page-policy'
import { stripEncryptedContent } from '../../shared/seo'
import { discoverPageFiles, getPagePath, resolvePageFile } from '../utils/pageSources'
import { createLightMarkdownRenderer } from './markdown'
import { matterOptions } from './markdown/transform/matter'
import { resolveMarkdownIncludes } from './markdown/utils/processInclude'

const debug = _debug('valaxy:local-search')

const LOCAL_SEARCH_INDEX_ID = '@localSearchIndex'
const LOCAL_SEARCH_INDEX_REQUEST_PATH = `/${LOCAL_SEARCH_INDEX_ID}`

interface IndexObject {
  id: string
  text: string
  title: string
  titles: string[]
}

export async function localSearchPlugin(
  options: ResolvedValaxyOptions,
  base?: MarkdownBase,
): Promise<Plugin> {
  const siteConfig = options.config.siteConfig

  if (siteConfig.search?.provider !== 'local') {
    return {
      name: 'valaxy:local-search',
      resolveId(id) {
        if (id.startsWith(LOCAL_SEARCH_INDEX_ID)) {
          return LOCAL_SEARCH_INDEX_REQUEST_PATH
        }
      },
      load(id) {
        if (id.startsWith(LOCAL_SEARCH_INDEX_REQUEST_PATH)) {
          return `export default '{}'`
        }
      },
    }
  }

  const srcDir = path.resolve(options.userRoot, 'pages')
  const md = await createLightMarkdownRenderer(options, base)
  let server: ViteDevServer | undefined

  async function render(file: string) {
    if (!fs.existsSync(file))
      return { html: '', shared: false }
    const relativePath = getPagePath(file, options.userRoot) || slash(path.relative(srcDir, file))
    if (isUnpublishedPage(relativePath, siteConfig.publishing))
      return { html: '', shared: false }
    const env: MarkdownEnv = { path: file, relativePath }
    const mdRaw = await fs.promises.readFile(file, 'utf-8')
    const { data, content } = matter(mdRaw, matterOptions)
    const fm = { ...siteConfig.frontmatter, ...data }
    if (fm.search === false || (fm.draft && !siteConfig.publishing?.drafts) || fm.hide || fm.password || fm.encrypt === true)
      return { html: '', shared: false }
    // Strip before expanding includes, and again afterward for encrypted included content.
    const expanded = resolveMarkdownIncludes(options.userRoot, stripEncryptedContent(content), file)
    const mdSrc = stripEncryptedContent(expanded.code)
    if (server && expanded.dependencies.size)
      server.watcher.add?.([...expanded.dependencies])
    const html = await md.renderAsync(mdSrc, env)
    return { html, shared: fm.sharedLocale === true, dependencies: expanded.dependencies }
  }

  const indexByLocales = new Map<string, MiniSearch<IndexObject>>()
  // Track which document IDs belong to each page file for incremental HMR updates
  const dependents = new Map<string, Set<string>>()
  const fileToDocIds = new Map<string, { locales: string[], ids: string[], dependencies?: Set<string> }>()

  function getIndexByLocale(locale: string) {
    let index = indexByLocales.get(locale)
    if (!index) {
      index = new MiniSearch<IndexObject>({
        fields: ['title', 'titles', 'text'],
        storeFields: ['title', 'titles'],
      })
      indexByLocales.set(locale, index)
    }
    return index
  }

  function onIndexUpdated() {
    if (server) {
      for (const locale of indexByLocales.keys())
        server.moduleGraph.onFileChange(LOCAL_SEARCH_INDEX_REQUEST_PATH + locale)
      server.moduleGraph.onFileChange(LOCAL_SEARCH_INDEX_REQUEST_PATH)
      const mod = server.moduleGraph.getModuleById(
        LOCAL_SEARCH_INDEX_REQUEST_PATH,
      )
      if (!mod)
        return
      server.ws.send({
        type: 'update',
        updates: [
          {
            acceptedPath: mod.url,
            path: mod.url,
            timestamp: Date.now(),
            type: 'js-update',
          },
        ],
      })
    }
  }

  function getDocId(file: string) {
    const relFile = getPagePath(file, options.userRoot) || slash(path.relative(srcDir, file))
    let id = slash(path.join('/', relFile))
    id = id.replace(/(^|\/)index\.md$/, '$1')
    id = id.replace(/\.md$/, '')
    return id
  }

  function getLocaleForPath(page: string): string {
    const languages = siteConfig.languages || ['en']
    const firstSegment = page.split('/')[0]
    if (languages.includes(firstSegment)) {
      return firstSegment
    }
    return 'root'
  }

  async function indexFile(page: string) {
    const file = resolvePageFile(page, options.userRoot)
    if (!file)
      return
    const fileId = getDocId(file)
    const { html, shared, dependencies } = await render(file)
    const locales = shared ? [...new Set(['root', ...siteConfig.languages || []])] : [getLocaleForPath(page)]
    const indexes = locales.map(getIndexByLocale)
    const sections = splitPageIntoSections(html)
    const docIds: string[] = []
    for (const section of sections) {
      if (!section || !(section.text || section.titles))
        break
      const { anchor, text, titles } = section
      const id = anchor ? [fileId, anchor].join('#') : fileId
      docIds.push(id)
      const record = {
        id,
        text,
        title: titles.at(-1)!,
        titles: titles.slice(0, -1),
      }
      for (const index of indexes)
        index.add(record)
    }
    fileToDocIds.set(page, { locales, ids: docIds, dependencies })
    for (const target of dependencies ?? []) {
      const parents = dependents.get(target) ?? new Set<string>()
      parents.add(page)
      dependents.set(target, parents)
    }
  }

  /**
   * Remove all indexed entries for a given page file.
   */
  async function discardFile(page: string): Promise<boolean> {
    const entry = fileToDocIds.get(page)
    if (!entry)
      return true
    for (const locale of entry.locales) {
      const index = indexByLocales.get(locale)
      if (!index)
        continue
      for (const id of entry.ids) {
        try {
          index.discard(id)
        }
        catch (e) {
          debug('Failed to discard document %s: %O', id, e)
          return false
        }
      }
    }
    // Discard is lazy: vacuum before exposing the index so private terms do not linger.
    await Promise.all(entry.locales.map(locale => indexByLocales.get(locale)?.vacuum()))
    for (const target of entry.dependencies ?? []) {
      const parents = dependents.get(target)
      parents?.delete(page)
      if (!parents?.size)
        dependents.delete(target)
    }
    fileToDocIds.delete(page)
    return true
  }

  async function scanForBuild() {
    debug('Indexing files for search...')
    indexByLocales.clear()
    fileToDocIds.clear()
    dependents.clear()
    await pMap([...(await discoverPageFiles(options.userRoot)).keys()], indexFile, {
      concurrency: 10,
    })
    debug('Indexing finished..., %d locales', indexByLocales.size)
  }

  let pendingUpdate = Promise.resolve()
  const changedPages = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined
  function queueFile(file: string) {
    const page = getPagePath(file, options.userRoot)
    if (page && file.endsWith('.md'))
      changedPages.add(page)
    for (const parent of dependents.get(slash(file)) ?? [])
      changedPages.add(parent)
    return changedPages.size > 0
  }

  function flushUpdates() {
    clearTimeout(timer)
    const pages = [...changedPages]
    changedPages.clear()
    pendingUpdate = pendingUpdate.catch(error => server?.config.logger.error(String(error))).then(async () => {
      for (const page of pages) {
        if (!await discardFile(page)) {
          await scanForBuild()
          break
        }
        await indexFile(page)
      }
      onIndexUpdated()
    })
    return pendingUpdate
  }

  return {
    name: 'valaxy:local-search',

    config: () => ({
      optimizeDeps: {
        include: [
          'valaxy > minisearch',
        ],
      },
    }),

    async configureServer(_server) {
      server = _server
      const onPageChange = (file: string) => {
        if (queueFile(file)) {
          clearTimeout(timer)
          timer = setTimeout(() => {
            void flushUpdates().catch(error => server?.config.logger.error(String(error)))
          }, 100)
        }
      }
      server.watcher.on('add', onPageChange).on('unlink', onPageChange)
      server.httpServer?.once('close', () => {
        clearTimeout(timer)
        server?.watcher.off('add', onPageChange).off('unlink', onPageChange)
      })
      await scanForBuild()
      onIndexUpdated()
    },

    resolveId(id) {
      if (id.startsWith(LOCAL_SEARCH_INDEX_ID)) {
        return `/${id}`
      }
    },

    async load(id) {
      if (id === LOCAL_SEARCH_INDEX_REQUEST_PATH) {
        if (process.env.NODE_ENV === 'production') {
          await scanForBuild()
        }
        const records: string[] = []
        // Shared pages alone should not shadow the unprefixed site's index.
        const localized = new Set<string>()
        for (const { locales, ids } of fileToDocIds.values()) {
          if (ids.length && locales.length === 1)
            localized.add(locales[0])
        }
        for (const [locale] of indexByLocales) {
          if (locale !== 'root' && !localized.has(locale))
            continue
          records.push(
            `${JSON.stringify(locale)}: () => import('${LOCAL_SEARCH_INDEX_ID}${locale}')`,
          )
        }
        return `export default {${records.join(',')}}`
      }
      else if (id.startsWith(LOCAL_SEARCH_INDEX_REQUEST_PATH)) {
        return `export default ${JSON.stringify(
          JSON.stringify(
            indexByLocales.get(
              id.replace(LOCAL_SEARCH_INDEX_REQUEST_PATH, ''),
            ) ?? {},
          ),
        )}`
      }
    },

    async handleHotUpdate({ file }) {
      if (queueFile(file))
        await flushUpdates()
    },
  }
}

const headingRegex = /<h(\d)[^>]*>(.*?<a[^>]* href="#[^"]*"[^>]*>[^<]*<\/a>)<\/h\1>/gi
const headingContentRegex = /(.*)<a[^>]* href="#([^"]*)"[^>]*>[^<]*<\/a>/i

/**
 * Splits HTML into sections based on headings
 */
export function* splitPageIntoSections(html: string) {
  const result = html.split(headingRegex)
  result.shift()
  let parentTitles: string[] = []
  for (let i = 0; i < result.length; i += 3) {
    const level = Number.parseInt(result[i]) - 1
    const heading = result[i + 1]
    const headingResult = headingContentRegex.exec(heading)
    const title = clearHtmlTags(headingResult?.[1] ?? '').trim()
    const anchor = headingResult?.[2] ?? ''
    const content = result[i + 2]
    if (!title || !content)
      continue
    let titles = parentTitles.slice(0, level)
    titles[level] = title
    titles = titles.filter(Boolean)
    yield { anchor, titles, text: getSearchableText(content) }
    if (level === 0) {
      parentTitles = [title]
    }
    else {
      parentTitles[level] = title
    }
  }
}

function getSearchableText(content: string) {
  return clearHtmlTags(content)
}

/**
 * Extract LaTeX source from KaTeX annotation element.
 * KaTeX renders `<annotation encoding="application/x-tex">...</annotation>` inside
 * a `<semantics>` block. We pull out that plain-text LaTeX so that math formulas
 * remain searchable (e.g. "E = mc^2") instead of becoming garbled span fragments.
 */
export function replaceKatexWithSource(html: string): string {
  // Replace each KaTeX wrapper with the original LaTeX from <annotation>
  return html.replace(
    /<span class="katex(?:-display)?">[\s\S]*?<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>[\s\S]*?<\/span>(?:<\/span>)?/g,
    (_, tex) => ` ${tex} `,
  )
}

export function clearHtmlTags(str: string) {
  // First, replace KaTeX-rendered blocks with their LaTeX source
  str = replaceKatexWithSource(str)
  // Then strip remaining HTML tags
  return str.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ')
}
