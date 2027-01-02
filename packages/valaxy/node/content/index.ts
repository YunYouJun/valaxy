import type { Options } from 'vue-router/unplugin'
import type { ValaxyNode } from '../types'
import type { AffectedResult, BatchResult, ChangedResult, ContentCheckResult, ContentDiagnostic, ContentPageInfo, ContentServiceOptions } from './types'
import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { dirname, relative, resolve } from 'pathe'
import { createRoutesContext, resolveOptions } from 'vue-router/unplugin'
import { isUnpublishedPage } from '../../shared/page-policy'
import { tObject } from '../../shared/utils/i18n'
import { createComponentChecker } from '../plugins/components/metadata'
import { scanSiteComponents } from '../plugins/components/site'
import { resolveDemo } from '../plugins/markdown/plugins/demo'
import { createMarkdownEngine } from '../plugins/markdown/renderer'
import { resolveMarkdownIncludes } from '../plugins/markdown/utils/processInclude'
import { createRouterOptions } from '../plugins/vueRouter'
import { clearGitTimestampCache, getGitTimestampCache } from '../utils/getGitTimestamp'
import { applyContentFixes, planContentFixes } from './fixes'
import { resolveContentLayouts } from './layouts'
import { createRuntimeChecker } from './runtime'
import { inside, parseMatter, readPage } from './source'

export { discoverContent } from './discovery'
export * from './types'

interface RouteInfo {
  path: string
  aliases: string[]
  files: string[]
  layout?: string | false
  frontmatter: Record<string, unknown>
}

function normalizeRoute(path: string) {
  return new URL(path, 'http://valaxy.local').pathname.replace(/\/$/, '') || '/'
}

function isLocalizedTitle(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return false
  const titles = Object.values(value)
  return titles.length > 0 && titles.every(title => typeof title === 'string')
}

function metadata(data: Record<string, unknown>, lang: string): ContentPageInfo['metadata'] {
  const result: ContentPageInfo['metadata'] = {}
  for (const key of ['title', 'description', 'date', 'updated', 'tags', 'categories', 'draft', 'hide']) {
    const field = data[key]
    const value = key === 'title' && isLocalizedTitle(field) ? tObject(field, lang) : field
    if (typeof value === 'string' || typeof value === 'boolean')
      result[key] = typeof value === 'string' ? value.slice(0, 2000) : value
    else if (value instanceof Date && Number.isFinite(value.getTime()))
      result[key] = value.toISOString()
    else if (Array.isArray(value))
      result[key] = value.flat(4).filter(item => typeof item === 'string').slice(0, 50).map(item => item.slice(0, 2000))
  }
  return result
}

/**
 * Inspect Markdown through Valaxy's route pipeline without starting a server.
 * Configured route/Markdown hooks run as they do during route generation. Scans
 * are serialized and rebuilt per request so edits and removals are observable.
 */
export function createContentService(app: ValaxyNode, settings: ContentServiceOptions = {}) {
  const { userRoot, config } = app.options
  if (settings.publicOnly && (settings.previewFixes || settings.runtime !== undefined))
    throw new Error('Fix previews and runtime checks require local access.')
  const runtime = settings.runtime === undefined ? undefined : createRuntimeChecker(userRoot, settings.runtime)
  const pagesRoot = resolve(userRoot, 'pages')
  const routerApp = { ...app, options: { ...app.options, redirects: [] } }
  let routerOptions: Promise<Options> | undefined
  let queue: Promise<unknown> = Promise.resolve()
  let release: (() => void) | undefined
  let disposed = false
  const parser = createMarkdownEngine()

  function unpublished(pagePath: string) {
    return isUnpublishedPage(pagePath.replace(/^pages\//, ''), config.siteConfig.publishing)
  }

  function visible(pagePath: string, data: Record<string, unknown>) {
    const keptPrivate = unpublished(pagePath) || Boolean(data.draft)
    if (settings.publicOnly && (data.password || data.encrypt || data.gallery_password || data.hide || (keptPrivate && !settings.includeDrafts)))
      throw new Error('Page unavailable under the MCP visibility policy.')
  }

  async function scanRoutes(): Promise<RouteInfo[]> {
    routerOptions ||= createRouterOptions(routerApp, undefined, parseMatter, (dispose) => {
      release = dispose
    }).catch((error) => {
      release?.()
      release = undefined
      routerOptions = undefined
      throw error
    })
    const options = await routerOptions
    const routes: RouteInfo[] = []
    routerApp.options.redirects.length = 0
    clearGitTimestampCache(getGitTimestampCache(routerApp.options))
    const context = createRoutesContext(resolveOptions({
      ...options,
      root: userRoot,
      dts: false,
      watch: false,
      async beforeWriteFiles(root) {
        await options.beforeWriteFiles?.(root)
        for (const route of root) {
          routes.push({
            path: route.fullPath,
            aliases: route.alias || [],
            files: [...route.components.values()].map(file => resolve(file)),
            layout: typeof route.meta.layout === 'string' || route.meta.layout === false ? route.meta.layout : undefined,
            frontmatter: {
              ...config.siteConfig.frontmatter,
              ...(route.meta.frontmatter || {}),
            } as Record<string, unknown>,
          })
        }
      },
    }))
    try {
      await context.scanPages(false)
      return routes
    }
    finally {
      context.stopWatcher()
    }
  }

  function project(path: string, file: string, routes: RouteInfo[], data: Record<string, unknown>, raw: string): ContentPageInfo {
    const matches = routes.filter(route => route.files.includes(file))
    for (const route of matches)
      visible(path, route.frontmatter)
    const resolved = matches[0]?.frontmatter || data
    const draft = Boolean(resolved.draft)
    const base = settings.base ?? config.vite?.base ?? '/'
    const basePath = new URL(base, 'http://valaxy.local').pathname.replace(/\/$/, '')
    return {
      path,
      ...(!settings.publicOnly && { revision: createHash('sha256').update(raw).digest('hex') }),
      routes: matches.map(route => ({
        path: route.path,
        aliases: route.aliases,
        previewPath: `${basePath}${route.path}`,
        layout: route.layout ?? config.layouts?.defaultLayout ?? 'default',
      })),
      metadata: metadata(resolved, config.siteConfig.lang),
      draft,
      hidden: Boolean(resolved.hide),
      includedInProductionRoutes: matches.some(route => !route.frontmatter.draft),
    }
  }

  function serialized<T>(run: () => Promise<T>): Promise<T> {
    if (disposed)
      return Promise.reject(new Error('Content service has been disposed.'))
    const result = queue.then(run)
    queue = result.catch(() => {})
    return result
  }

  async function inspectPage(path: string): Promise<ContentPageInfo> {
    return serialized(async () => {
      const { raw, file } = await readPage(userRoot, path)
      const { data, content } = parseMatter(raw)
      const merged = { ...config.siteConfig.frontmatter, ...data }
      visible(path, merged)
      const routes = await scanRoutes()
      const page = project(path, file, routes, merged, raw)
      if (!settings.publicOnly) {
        const { dependencies } = resolveMarkdownIncludes(userRoot, content, file)
        page.dependencies = Array.from(dependencies, target => relative(userRoot, target))
      }
      return page
    })
  }

  // Scope expensive scans to one request so subsequent calls see filesystem changes.
  function createPageChecker() {
    let routesPromise: Promise<RouteInfo[]> | undefined
    let layouts: Promise<Set<string>> | undefined
    let components: ReturnType<typeof scanSiteComponents> | undefined
    const registry = () => components ??= scanSiteComponents(app.options)
    let previous: { key: string, checker: Awaited<ReturnType<typeof createComponentChecker>> } | undefined
    async function getChecker(root: string, files: string[]) {
      const key = JSON.stringify(files.sort())
      if (previous?.key !== key)
        previous = { key, checker: await createComponentChecker(root, files) }
      return previous.checker
    }
    async function checkOne(path: string, fix = false): Promise<ContentCheckResult> {
      const { raw, file, realFile } = await readPage(userRoot, path)
      const diagnostics: ContentDiagnostic[] = []
      const add = (code: string, severity: ContentDiagnostic['severity'], message: string, hint: string, line?: number) => diagnostics.push({ code, severity, message, hint, ...(line ? { line } : {}) })
      const result = (page?: ContentPageInfo): ContentCheckResult => ({ path, ok: !diagnostics.some(d => d.severity === 'error'), ...(page ? { page } : {}), diagnostics: diagnostics.slice(0, 100), totalDiagnostics: diagnostics.length })
      let parsed: ReturnType<typeof parseMatter>
      try {
        parsed = parseMatter(raw)
      }
      catch {
        add('invalid-frontmatter', 'error', 'Frontmatter could not be parsed as data.', 'Check YAML syntax and use YAML or JSON, not executable JavaScript.', 1)
        return result()
      }
      const { data, content } = parsed
      visible(path, { ...config.siteConfig.frontmatter, ...data })
      const fieldLine = (key: string) => raw.split('\n').findIndex(line => line.startsWith(`${key}:`)) + 1 || 1
      if (data.title !== undefined && typeof data.title !== 'string' && !isLocalizedTitle(data.title))
        add('frontmatter-type', 'error', 'title must be a string or a non-empty map of localized strings.', 'Use a text title or map locale codes to text.', fieldLine('title'))
      for (const key of ['description', 'layout', 'lang', 'cover']) {
        if (data[key] !== undefined && typeof data[key] !== 'string' && !(key === 'layout' && data[key] === false))
          add('frontmatter-type', 'error', `${key} must be a string${key === 'layout' ? ' or false' : ''}.`, `Correct the ${key} frontmatter field.`, fieldLine(key))
      }
      for (const key of ['draft', 'hide', 'toc', 'comment']) {
        if (data[key] !== undefined && typeof data[key] !== 'boolean' && !(key === 'hide' && data[key] === 'index'))
          add('frontmatter-type', 'error', `${key} must be a boolean${key === 'hide' ? ' or "index"' : ''}.`, 'Use unquoted true or false in YAML.', fieldLine(key))
      }
      for (const key of ['date', 'updated']) {
        if (data[key] !== undefined && !(typeof data[key] === 'string' || data[key] instanceof Date))
          add('frontmatter-date', 'error', `${key} must be a date string.`, 'Use an ISO date such as 2026-09-19.', fieldLine(key))
        else if (data[key] !== undefined && !Number.isFinite(new Date(data[key]).getTime()))
          add('frontmatter-date', 'error', `${key} is not a valid date.`, 'Use an ISO date such as 2026-09-19.', fieldLine(key))
      }
      for (const key of ['tags', 'categories']) {
        const value = data[key]
        if (value === undefined || typeof value === 'string')
          continue
        const items = key === 'categories' && Array.isArray(value) ? value.flat() : value
        if (!Array.isArray(items) || !items.every(item => typeof item === 'string')) {
          const hint = key === 'tags' ? 'Use a string or a flat list of strings.' : 'Use a string or a list of names and paths, e.g. [[Web, Vue], Tools].'
          add('frontmatter-type', 'error', `Invalid ${key} format.`, hint, fieldLine(key))
        }
      }

      let routes: RouteInfo[]
      try {
        routes = await (routesPromise ??= scanRoutes())
      }
      catch {
        add('route-resolution-failed', 'error', 'The project route pipeline could not complete.', 'Check frontmatter in other pages and configured route/Markdown hooks; run valaxy dev for full local errors.')
        return result()
      }
      const page = project(path, file, routes, data, raw)
      if (!page.routes.length && !unpublished(path))
        add('route-missing', 'error', 'This file does not appear in the resolved route tree.', 'Check router exclusions, page overrides and route hooks.')
      const routePaths = new Map<string, Set<RouteInfo>>()
      for (const route of routes) {
        for (const routePath of [route.path, ...route.aliases]) {
          const key = normalizeRoute(routePath.startsWith('/') ? routePath : `${dirname(route.path)}/${routePath}`)
          const owners = routePaths.get(key) || new Set<RouteInfo>()
          if (route.files.length)
            owners.add(route)
          routePaths.set(key, owners)
        }
      }
      for (const route of routes.filter(route => route.files.includes(file))) {
        for (const routePath of [route.path, ...route.aliases]) {
          const key = normalizeRoute(routePath.startsWith('/') ? routePath : `${dirname(route.path)}/${routePath}`)
          if ((routePaths.get(key)?.size || 0) > 1)
            add('route-collision', 'error', `The route or alias ${key} is used by multiple pages.`, 'Choose a unique route path or alias in your route hooks.')
        }
      }

      const isPost = page.routes.some(route => route.path.startsWith('/posts/') || route.layout === 'post')
      if (isPost && !page.draft && (data.description === undefined || (typeof data.description === 'string' && !data.description.trim()))) {
        add(
          'missing-description',
          'warning',
          'Post is missing a frontmatter description.',
          'Add a concise description in frontmatter for SEO, RSS, and social sharing.',
          data.description !== undefined ? fieldLine('description') : 1,
        )
      }

      try {
        const layoutNames = await (layouts ??= resolveContentLayouts(app.options))
        for (const layout of new Set(page.routes.map(route => route.layout))) {
          if (layout !== false && !layoutNames.has(layout))
            add('layout-missing', 'warning', `Layout "${layout}" was not found in the configured layout directories.`, 'Provide the layout component or choose an existing layout.', fieldLine('layout'))
        }
      }
      catch {
        add('layout-resolution-failed', 'warning', 'The layout registry could not be inspected.', 'Check layout directories and plugin configuration locally.')
      }

      const publicDir = settings.publicDir ?? (config.vite?.publicDir === false ? false : resolve(userRoot, config.vite?.publicDir || 'public'))
      const exists = async (target: string) => {
        try {
          return (await stat(target)).isFile()
        }
        catch { return false }
      }
      const contentLine = raw.slice(0, raw.length - content.length).split('\n').length - 1
      const expanded = settings.publicOnly ? undefined : resolveMarkdownIncludes(userRoot, content, file, contentLine)
      if (expanded) {
        page.dependencies = Array.from(expanded.dependencies, target => relative(userRoot, target))
        for (const issue of expanded.errors)
          diagnostics.push({ ...issue, severity: 'error' })
      }
      const body = expanded?.code ?? content
      const bodyStart = diagnostics.length
      const tokens = parser.parse(body, {})
      const seen = new Set<string>()
      if ((settings.checkVue || settings.previewFixes) && !settings.publicOnly) {
        const { checkVueComponents } = await import('./vue')
        for (const diagnostic of await checkVueComponents(raw.slice(0, raw.length - content.length) + body, body, contentLine, userRoot, registry, getChecker))
          diagnostics.push(diagnostic)
      }
      for (const token of tokens) {
        if (token.type === 'fence' && token.info.trim() === 'demo') {
          const demo = resolveDemo(token.content, registry)
          if ('code' in demo)
            add(demo.code, 'error', demo.message, demo.hint, contentLine + (token.map?.[0] || 0) + 1)
        }
        let row = token.map?.[0] ?? 0
        for (const child of token.children || []) {
          if (child.type === 'softbreak' || child.type === 'hardbreak')
            row++
          if (child.type !== 'link_open' && child.type !== 'image')
            continue
          const target = child.attrGet(child.type === 'image' ? 'src' : 'href') || ''
          if (!target || target.startsWith('#') || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(target))
            continue
          let url: string
          try {
            url = decodeURIComponent(target.split(/[?#]/)[0])
          }
          catch {
            add('invalid-link', 'error', 'A local link contains invalid URL encoding.', 'Correct the percent-encoded characters.', contentLine + row + 1)
            continue
          }
          const origin = expanded?.origins[row]
          const key = `${origin?.file ?? path}:${child.type}:${url}`
          if (seen.has(key))
            continue
          seen.add(key)
          const line = contentLine + row + 1
          const base = new URL(settings.base ?? config.vite?.base ?? '/', 'http://valaxy.local').pathname.replace(/\/$/, '')
          const pathname = base && url.startsWith(`${base}/`) ? url.slice(base.length) : url
          // Preserve URL encoding for router comparisons; decode only when
          // resolving filesystem assets so percent signs are not decoded twice.
          const resolvedUrl = new URL(target.split(/[?#]/)[0], `http://valaxy.local${page.routes[0]?.path || '/'}`).pathname
          const routePath = base && resolvedUrl.startsWith(`${base}/`) ? resolvedUrl.slice(base.length) : resolvedUrl
          let found = false
          let targets: RouteInfo[] = []
          if (child.type === 'link_open') {
            targets = [...(routePaths.get(normalizeRoute(routePath)) || [])]
            found = targets.length > 0
          }
          const source = pathname.startsWith('/') ? resolve(pagesRoot, `.${pathname}`) : resolve(dirname(file), pathname)
          if (!found && child.type === 'link_open' && /\.(?:md|vue)$/.test(source)) {
            targets = routes.filter(route => route.files.includes(source))
            found = targets.length > 0
          }
          if (targets.length && targets.every(route => route.frontmatter.draft) && !page.draft)
            add('link-to-draft', 'warning', `The link ${target} points to a draft route.`, 'Publish the target or remove the link before publishing this page.', line)
          if (!found && !/\.(?:md|vue)$/.test(source) && inside(userRoot, source))
            found = await exists(source)
          if (!found && publicDir && (child.type === 'link_open' || pathname.startsWith('/'))) {
            const asset = resolve(publicDir, `.${child.type === 'link_open' ? decodeURIComponent(routePath) : pathname}`)
            if (inside(publicDir, asset))
              found = await exists(asset)
          }
          if (!found)
            add(child.type === 'image' ? 'missing-image' : 'missing-link', 'warning', `Local ${child.type === 'image' ? 'image' : 'link'} target not found: ${target}`, 'Check the resolved route, source-relative file path or public asset path. Custom runtime routes and asset resolvers are not checked.', line)
        }
      }
      if (expanded?.origins.length) {
        const starts = [0]
        for (let i = 0; i < raw.length; i++) {
          if (raw[i] === '\n')
            starts.push(i + 1)
        }
        for (const issue of diagnostics.slice(bodyStart)) {
          const origin = expanded.origins[(issue.line ?? 0) - contentLine - 1]
          if (!origin) {
            delete issue.fix
            continue
          }
          issue.line = origin.line
          if (origin.file !== path)
            issue.file = origin.file
          if (issue.fix) {
            // Never edit a shared fragment through a referring article.
            const start = starts[origin.line - 1] + (issue.column ?? 1) - 1
            if (issue.file || !raw.startsWith(issue.fix.original, start))
              delete issue.fix
            else
              issue.fix = { ...issue.fix, start, end: start + issue.fix.original.length }
          }
        }
      }
      const runtimeUrls: string[] = []
      if (runtime) {
        for (const route of page.routes) {
          const { url, diagnostics: issues } = await runtime.check(route.previewPath)
          runtimeUrls.push(url)
          diagnostics.push(...issues)
        }
        if (!runtimeUrls.length && !diagnostics.some(issue => issue.code === 'route-missing'))
          add('runtime-navigation', 'error', 'No preview route for this article.', 'Check publishing exclusions and route configuration.')
      }
      const report = result(page)
      if (runtime)
        report.runtimeUrls = runtimeUrls
      if (settings.previewFixes) {
        const { edits } = planContentFixes(raw, diagnostics)
        report.fixPlan = { path, edits, manualDiagnostics: diagnostics.length - edits.length }
      }
      if (fix)
        report.fixed = await applyContentFixes(realFile, raw, diagnostics)
      return report
    }
    return { checkOne, registry }
  }

  async function checkPage(path: string, { fix = false } = {}): Promise<ContentCheckResult> {
    if (fix && (settings.previewFixes || runtime))
      throw new Error('Run previews and runtime checks separately from --fix.')
    if (fix && (!settings.checkVue || settings.publicOnly))
      throw new Error('Fixes require a local Vue check.')
    const checked = await serialized(() => createPageChecker().checkOne(path, fix))
    if (checked.fixed)
      return { ...await checkPage(path), fixed: checked.fixed }
    return fix ? { ...checked, fixed: 0 } : checked
  }

  async function scanBatch(input: string | string[], check: boolean) {
    const { findAffectedPages } = await import('./affected')
    const { registry, checkOne } = createPageChecker()
    const { pages, skipped, fallback } = await findAffectedPages(app.options, input, registry)
    const result: BatchResult = { pages, skipped, ok: !skipped.length }
    if (check) {
      for (const entry of result.pages) {
        const { page, ok, diagnostics, totalDiagnostics, fixPlan, runtimeUrls } = await checkOne(entry.path)
        Object.assign(entry, { revision: page?.revision, ok, diagnostics, totalDiagnostics, fixPlan, runtimeUrls })
        if (!ok)
          result.ok = false
      }
    }
    return { ...result, fallback }
  }

  async function inspectAffected(input: string, { check = false } = {}): Promise<AffectedResult> {
    if (settings.publicOnly)
      throw new Error('Affected page discovery requires local access.')
    return serialized(async () => {
      const { pages, skipped, ok } = await scanBatch(input, check)
      return { affected: relative(userRoot, resolve(userRoot, input)), pages, skipped, ok }
    })
  }

  async function checkChanged(base?: string): Promise<ChangedResult> {
    if (settings.publicOnly)
      throw new Error('Git change discovery requires local access.')
    return serialized(async () => {
      const { changedFiles } = await import('./changed')
      const changed = await changedFiles(userRoot, base)
      return { changed, ...await scanBatch(changed, true) }
    })
  }

  async function dispose() {
    disposed = true
    await queue
    release?.()
    await runtime?.close()
    release = undefined
  }

  return { inspectPage, checkPage, inspectAffected, checkChanged, dispose }
}
