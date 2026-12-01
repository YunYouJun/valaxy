import type { InjectionKey } from 'vue'

export const VALAXY_LAZY_INTEGRITY_MAP_KEY = Symbol.for('valaxy.lazy.integrityMap') as InjectionKey<ReadonlyMap<string, string> | Record<string, string>>

export interface LazyStylesheetRetryDeps {
  origin?: string
  doc?: Document
  inFlightStylesheets?: Map<string, Promise<void>>
}

export interface CssLinkRequestAttrs {
  integrity: string
  hasCrossOrigin: boolean
  crossOrigin: string | null
  referrerPolicy: string
  fetchPriority: string
  media: string
  title: string
  blocking: string
  nonce: string
  fromFailed?: boolean
}

export const FAILED_CSS_LINKS_KEY = '__valaxyLazyFailedCssLinks__'
export const CSS_LINK_ATTRS_BY_DOC_KEY = '__valaxyLazyCssLinkAttrsByDoc__'

export function getDefaultOrigin(explicitOrigin?: string): string {
  if (explicitOrigin)
    return explicitOrigin
  if (typeof window !== 'undefined' && window.location?.origin)
    return window.location.origin
  return ''
}

export function stripLazyRetryFromUrl(parsed: URL): string {
  if (!parsed.search)
    return parsed.href
  const rawParts = parsed.search.slice(1).split('&')
  const parts = rawParts.filter(part => !/^lazy-retry(?:=|$)/.test(part))
  if (parts.length === rawParts.length)
    return parsed.href
  const nextSearch = parts.length > 0 ? `?${parts.join('&')}` : ''
  const qIndex = parsed.href.indexOf('?')
  const prefix = qIndex === -1 ? parsed.href : parsed.href.slice(0, qIndex)
  return `${prefix}${nextSearch}${parsed.hash}`
}

export function isMediaApplicable(link: HTMLLinkElement): boolean {
  const rawMedia = typeof link.media === 'string'
    ? link.media
    : (link.getAttribute?.('media') ?? '')
  const media = rawMedia.trim()
  if (!media || /^all$/i.test(media))
    return true
  if (/^print$/i.test(media))
    return false
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return Boolean(window.matchMedia(media).matches)
    }
    catch {
      return false
    }
  }
  return /^screen$/i.test(media)
}

export function isStylesheetRel(rel: string | null | undefined): boolean {
  if (!rel)
    return false
  return rel.trim().toLowerCase().split(/\s+/).includes('stylesheet')
}

export function isUsableStylesheetLink(link: HTMLLinkElement | undefined): link is HTMLLinkElement {
  if (!link || link.disabled || link.hasAttribute?.('disabled'))
    return false
  const rel = link.getAttribute?.('rel') ?? link.rel
  if (!isStylesheetRel(rel))
    return false
  const sheet = (link as { sheet?: { disabled?: boolean } | null }).sheet
  if (sheet?.disabled)
    return false
  return isMediaApplicable(link)
}

export function isStylesheetLinkLoaded(link: HTMLLinkElement | undefined): boolean {
  if (!isUsableStylesheetLink(link))
    return false
  const sheet = (link as { sheet?: { disabled?: boolean } | null }).sheet
  return Boolean(sheet && !sheet.disabled)
}

export function getFailedCssLinks(): WeakSet<HTMLLinkElement> {
  const scope = globalThis as Record<string, unknown>
  if (!(scope[FAILED_CSS_LINKS_KEY] instanceof WeakSet))
    scope[FAILED_CSS_LINKS_KEY] = new WeakSet<HTMLLinkElement>()
  return scope[FAILED_CSS_LINKS_KEY] as WeakSet<HTMLLinkElement>
}

export function getCssLinkAttrsMap(doc: Document): Map<string, CssLinkRequestAttrs> | null {
  if (!doc || typeof doc !== 'object')
    return null
  const scope = globalThis as Record<string, unknown>
  if (!(scope[CSS_LINK_ATTRS_BY_DOC_KEY] instanceof WeakMap))
    scope[CSS_LINK_ATTRS_BY_DOC_KEY] = new WeakMap<Document, Map<string, CssLinkRequestAttrs>>()
  const byDoc = scope[CSS_LINK_ATTRS_BY_DOC_KEY] as WeakMap<Document, Map<string, CssLinkRequestAttrs>>
  let map = byDoc.get(doc)
  if (!(map instanceof Map)) {
    map = new Map<string, CssLinkRequestAttrs>()
    byDoc.set(doc, map)
  }
  return map
}

function readLinkAttrValue(link: HTMLLinkElement, attrName: string, propName: string): string {
  const attrVal = typeof link.getAttribute === 'function' ? link.getAttribute(attrName) : null
  if (typeof attrVal === 'string' && attrVal.length > 0)
    return attrVal
  const propVal = (link as unknown as Record<string, unknown>)[propName]
  return typeof propVal === 'string' && propVal.length > 0 ? propVal : ''
}

function readLinkBlockingValue(link: HTMLLinkElement): string {
  const attrVal = typeof link.getAttribute === 'function' ? link.getAttribute('blocking') : null
  if (typeof attrVal === 'string' && attrVal.length > 0)
    return attrVal
  const blocking = (link as unknown as { blocking?: unknown }).blocking
  if (typeof blocking === 'string' && blocking.length > 0)
    return blocking
  if (blocking && typeof blocking === 'object' && typeof (blocking as { value?: unknown }).value === 'string') {
    const val = (blocking as { value: string }).value
    if (val.length > 0)
      return val
  }
  return ''
}

export function extractCssLinkAttrs(link: HTMLLinkElement): CssLinkRequestAttrs {
  const attrCO = typeof link.getAttribute === 'function' ? link.getAttribute('crossorigin') : null
  const hasAttrCO = typeof link.hasAttribute === 'function' ? link.hasAttribute('crossorigin') : false
  const propCO = typeof link.crossOrigin === 'string' ? link.crossOrigin : null
  const hasCrossOrigin = hasAttrCO || attrCO !== null || propCO !== null
  const crossOrigin = attrCO !== null ? attrCO : (hasCrossOrigin ? (propCO ?? '') : null)
  return {
    integrity: readLinkAttrValue(link, 'integrity', 'integrity'),
    hasCrossOrigin,
    crossOrigin,
    referrerPolicy: readLinkAttrValue(link, 'referrerpolicy', 'referrerPolicy'),
    fetchPriority: readLinkAttrValue(link, 'fetchpriority', 'fetchPriority'),
    media: readLinkAttrValue(link, 'media', 'media'),
    title: readLinkAttrValue(link, 'title', 'title'),
    blocking: readLinkBlockingValue(link),
    nonce: readLinkAttrValue(link, 'nonce', 'nonce'),
  }
}

export function normalizeCssIntegrity(integrity: string): string {
  return [...new Set(integrity.trim().split(/\s+/).filter(Boolean))].sort().join(' ')
}

function normalizeCssCorsMode(attrs: CssLinkRequestAttrs): 'none' | 'anonymous' | 'use-credentials' {
  if (!attrs.hasCrossOrigin)
    return 'none'
  return String(attrs.crossOrigin ?? '').trim().toLowerCase() === 'use-credentials'
    ? 'use-credentials'
    : 'anonymous'
}

export function isCssLinkCompatible(
  link: HTMLLinkElement | undefined,
  requiredAttrs: CssLinkRequestAttrs | undefined,
): boolean {
  if (!requiredAttrs)
    return true
  if (!link)
    return false
  const candidate = extractCssLinkAttrs(link)
  const requiredIntegrity = normalizeCssIntegrity(requiredAttrs.integrity)
  if (requiredIntegrity && normalizeCssIntegrity(candidate.integrity) !== requiredIntegrity)
    return false
  if (normalizeCssCorsMode(candidate) !== normalizeCssCorsMode(requiredAttrs))
    return false
  if (candidate.referrerPolicy.trim().toLowerCase() !== requiredAttrs.referrerPolicy.trim().toLowerCase())
    return false
  return true
}

export function rememberCssLinkAttrs(
  doc: Document,
  canonicalCssUrl: string,
  link: HTMLLinkElement | undefined,
  fromFailed = false,
): void {
  if (!link)
    return
  const scope = globalThis as Record<string, unknown>
  const managed = scope.__valaxyLazyManagedCssLinks__
  if (managed instanceof WeakSet && managed.has(link))
    return
  const map = getCssLinkAttrsMap(doc)
  if (!map)
    return
  const next = extractCssLinkAttrs(link)
  next.fromFailed = Boolean(fromFailed || getFailedCssLinks().has(link))
  const prev = map.get(canonicalCssUrl)
  const prevRank = prev ? (normalizeCssIntegrity(prev.integrity) ? 2 : 0) + (prev.fromFailed ? 1 : 0) : -1
  const nextRank = (normalizeCssIntegrity(next.integrity) ? 2 : 0) + (next.fromFailed ? 1 : 0)
  if (prev && prevRank > nextRank)
    return
  map.set(canonicalCssUrl, next)
}

export function getMatchingStylesheetLinks(
  doc: Document,
  canonicalCssUrl: string,
  origin?: string,
): HTMLLinkElement[] {
  const matches: HTMLLinkElement[] = []
  const links = doc.getElementsByTagName('link')
  for (let i = links.length - 1; i >= 0; i -= 1) {
    const link = links[i]
    if (!isUsableStylesheetLink(link))
      continue
    const href = link.href || link.getAttribute?.('href')
    if (!href)
      continue
    if (canonicalizeSameOriginStylesheetUrl(href, origin) === canonicalCssUrl)
      matches.push(link)
  }
  return matches
}

/**
 * Normalize an HTTP(S) `.css` stylesheet URL (same-origin or cross-origin) by stripping retry query parameters.
 */
export function canonicalizeStylesheetUrl(url: string, origin?: string): string | null {
  const baseOrigin = getDefaultOrigin(origin)
  try {
    const parsed = baseOrigin ? new URL(url, baseOrigin) : new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
      return null
    if (!/\.css$/i.test(parsed.pathname))
      return null

    return stripLazyRetryFromUrl(parsed)
  }
  catch {
    return null
  }
}

/**
 * Normalize a same-origin `.css` URL by stripping retry query parameters, returning `null` otherwise.
 */
export function canonicalizeSameOriginStylesheetUrl(url: string, origin?: string): string | null {
  const baseOrigin = getDefaultOrigin(origin)
  if (!baseOrigin)
    return null

  const canonical = canonicalizeStylesheetUrl(url, baseOrigin)
  if (!canonical)
    return null

  try {
    return new URL(canonical).origin === baseOrigin ? canonical : null
  }
  catch {
    return null
  }
}

/**
 * Extract a canonical stylesheet URL (same-origin or cross-origin) from a Vite CSS preload error message.
 */
export function extractStylesheetUrl(error: unknown, origin?: string): string | null {
  const message = error instanceof Error ? error.message : String(error ?? '')
  // Vite emits exact URLs without trailing sentence punctuation; keep characters like `.` in signed queries.
  const viteMatch = message.match(/Unable to preload CSS for ([^\s'"]+)/i)
  if (viteMatch)
    return canonicalizeStylesheetUrl(viteMatch[1], origin)

  const match = message.match(/https?:\/\/[^\s'"]+/i)
  if (!match)
    return null

  const candidate = match[0].replace(/[.,;:)\]]+$/, '')
  return canonicalizeStylesheetUrl(candidate, origin)
}

/**
 * Extract a canonical same-origin stylesheet URL from a Vite CSS preload error message.
 */
export function extractSameOriginStylesheetUrl(error: unknown, origin?: string): string | null {
  const url = extractStylesheetUrl(error, origin)
  return url ? canonicalizeSameOriginStylesheetUrl(url, origin) : null
}

/**
 * Return true when a matching stylesheet `<link>` (same-origin or cross-origin) is already attached and loaded.
 */
export function isAnyOriginStylesheetLoaded(
  cssUrl: string,
  deps?: Pick<LazyStylesheetRetryDeps, 'origin' | 'doc'>,
): boolean {
  const canonicalCssUrl = canonicalizeStylesheetUrl(cssUrl, deps?.origin)
  const doc = deps?.doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!canonicalCssUrl || !doc)
    return false

  const failedLinks = getFailedCssLinks()
  const links = doc.getElementsByTagName('link')
  const matchingLinks: HTMLLinkElement[] = []
  for (let i = links.length - 1; i >= 0; i -= 1) {
    const link = links[i]
    if (!isUsableStylesheetLink(link))
      continue
    const href = link.href || link.getAttribute?.('href')
    if (!href)
      continue
    if (canonicalizeStylesheetUrl(href, deps?.origin) === canonicalCssUrl) {
      rememberCssLinkAttrs(doc, canonicalCssUrl, link, failedLinks.has(link))
      matchingLinks.push(link)
    }
  }
  const requiredAttrs = getCssLinkAttrsMap(doc)?.get(canonicalCssUrl)
  return matchingLinks.some(
    link => !failedLinks.has(link) && isStylesheetLinkLoaded(link) && isCssLinkCompatible(link, requiredAttrs),
  )
}

/**
 * Return true when a matching same-origin stylesheet `<link>` is already attached and loaded.
 */
export function isStylesheetLoaded(
  cssUrl: string,
  deps?: Pick<LazyStylesheetRetryDeps, 'origin' | 'doc'>,
): boolean {
  const canonicalCssUrl = canonicalizeSameOriginStylesheetUrl(cssUrl, deps?.origin)
  const doc = deps?.doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!canonicalCssUrl || !doc)
    return false

  const failedLinks = getFailedCssLinks()
  const matchingLinks = getMatchingStylesheetLinks(doc, canonicalCssUrl, deps?.origin)
  for (const link of matchingLinks)
    rememberCssLinkAttrs(doc, canonicalCssUrl, link, failedLinks.has(link))
  const requiredAttrs = getCssLinkAttrsMap(doc)?.get(canonicalCssUrl)
  return matchingLinks.some(
    link => !failedLinks.has(link) && isStylesheetLinkLoaded(link) && isCssLinkCompatible(link, requiredAttrs),
  )
}

export interface DocumentImportMapSnapshot {
  initialBaseURI: string
  seenScripts: WeakSet<HTMLScriptElement>
  integrityByUrl: Map<string, string>
  importsMap: Map<string, string | null>
  scopesByPrefix: Map<string, Map<string, string | null>>
  imports: Array<[string, string | null]>
  scopes: Array<{ prefix: string, entries: Array<[string, string | null]> }>
  hasAnyImportMap: boolean
  hasUncertainIntegrity: boolean
  hasUncertainScopes: boolean
  policyListeners: Set<() => void>
  lastNotifiedIntegritySignature: string
  observerAttached?: boolean
}

const IMPORT_MAP_SNAPSHOTS_KEY = '__valaxyLazyImportMapSnapshots__'
const URL_SCHEME_RE = /^[a-z][a-z\d+\-.]*:/i

function isDotRelativeOrPathSpecifier(rawKey: string): boolean {
  return rawKey.startsWith('./') || rawKey.startsWith('../') || rawKey.startsWith('/') || URL_SCHEME_RE.test(rawKey)
}

function isDotRelativeOnly(rawKey: string): boolean {
  return !rawKey.startsWith('/') && !URL_SCHEME_RE.test(rawKey)
}

function getImportMapSnapshotsMap(): WeakMap<Document, DocumentImportMapSnapshot> {
  const scope = globalThis as Record<string, unknown>
  if (!(scope[IMPORT_MAP_SNAPSHOTS_KEY] instanceof WeakMap))
    scope[IMPORT_MAP_SNAPSHOTS_KEY] = new WeakMap<Document, DocumentImportMapSnapshot>()
  return scope[IMPORT_MAP_SNAPSHOTS_KEY] as WeakMap<Document, DocumentImportMapSnapshot>
}

function getNavigationInitialUrl(): string | null {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function')
    return null
  try {
    const entries = performance.getEntriesByType('navigation')
    const first = entries?.[0] as { name?: unknown } | undefined
    if (typeof first?.name === 'string' && /^https?:/i.test(first.name))
      return first.name
  }
  catch {}
  return null
}

function getDocumentBaseUrl(doc: Document, baseOrigin?: string): string {
  const rawBase = typeof doc.baseURI === 'string' && doc.baseURI.length > 0 ? doc.baseURI : undefined
  if (rawBase && rawBase !== 'about:blank')
    return rawBase
  return baseOrigin || (typeof window !== 'undefined' && window.location?.href ? window.location.href : 'http://localhost')
}

function isSnapshotBaseDrifted(targetDoc: Document, snapshot: DocumentImportMapSnapshot, currentBaseUrl: string): boolean {
  const navInitialUrl = typeof document !== 'undefined' && targetDoc === document ? getNavigationInitialUrl() : null
  let sameNavOrigin = false
  if (navInitialUrl) {
    try {
      sameNavOrigin = new URL(navInitialUrl).origin === new URL(currentBaseUrl).origin
    }
    catch {}
  }
  return Boolean(
    currentBaseUrl !== snapshot.initialBaseURI
    || (sameNavOrigin && navInitialUrl && currentBaseUrl !== navInitialUrl),
  )
}

function syncSnapshotSortedMaps(snapshot: DocumentImportMapSnapshot): void {
  snapshot.imports = Array.from(snapshot.importsMap.entries()).sort((a, b) => b[0].length - a[0].length)
  snapshot.scopes = Array.from(snapshot.scopesByPrefix.entries())
    .sort((a, b) => b[0].length - a[0].length)
    .map(([prefix, map]) => ({
      prefix,
      entries: Array.from(map.entries()).sort((a, b) => b[0].length - a[0].length),
    }))
}

function mergeNormalizedAddressMap(
  target: Map<string, string | null>,
  rawMap: unknown,
  baseUrl: string,
  hasBaseDrifted: boolean,
): { uncertainDotRelative: boolean } {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap))
    return { uncertainDotRelative: false }
  let uncertainDotRelative = false
  for (const [rawKey, rawVal] of Object.entries(rawMap as Record<string, unknown>)) {
    let normalizedKey = rawKey
    if (isDotRelativeOrPathSpecifier(rawKey)) {
      if (hasBaseDrifted && isDotRelativeOnly(rawKey))
        uncertainDotRelative = true
      try {
        normalizedKey = new URL(rawKey, baseUrl).href
      }
      catch {
        continue
      }
    }
    let resolvedVal: string | null = null
    if (typeof rawVal === 'string') {
      if (hasBaseDrifted && isDotRelativeOnly(rawVal))
        uncertainDotRelative = true
      if (isDotRelativeOrPathSpecifier(rawVal)) {
        try {
          resolvedVal = new URL(rawVal, baseUrl).href
          if (normalizedKey.endsWith('/') && !resolvedVal.endsWith('/'))
            resolvedVal = null
        }
        catch {
          resolvedVal = null
        }
      }
      else {
        resolvedVal = null
      }
    }
    if (!target.has(normalizedKey))
      target.set(normalizedKey, resolvedVal)
  }
  return { uncertainDotRelative }
}

function getSnapshotIntegrityStateSignature(snapshot: DocumentImportMapSnapshot): string {
  const entries = Array.from(snapshot.integrityByUrl.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([url, raw]) => `${url}=${normalizeIntegrityTokens(raw)}`)
    .join(',')
  return `${snapshot.hasUncertainIntegrity ? '1' : '0'}:${entries}`
}

function notifyPolicyListenersIfChanged(snapshot: DocumentImportMapSnapshot): void {
  const nextSignature = getSnapshotIntegrityStateSignature(snapshot)
  if (nextSignature === snapshot.lastNotifiedIntegritySignature)
    return
  snapshot.lastNotifiedIntegritySignature = nextSignature
  for (const listener of Array.from(snapshot.policyListeners))
    listener()
}

function ingestDocumentImportMapElement(
  el: Element,
  snapshot: DocumentImportMapSnapshot,
  currentBaseUrl: string,
  baseDrifted: boolean,
  forcedTag?: 'SCRIPT' | 'LINK',
  allowAttributeUpdate = false,
): boolean {
  const tag = forcedTag ?? el.tagName?.toUpperCase()
  if (tag === 'SCRIPT') {
    const script = el as HTMLScriptElement
    const scriptType = (script.getAttribute?.('type') ?? (script as { type?: string }).type ?? '').trim().toLowerCase()
    if (scriptType !== 'importmap')
      return false
    snapshot.hasAnyImportMap = true
    if (snapshot.seenScripts.has(script))
      return false
    snapshot.seenScripts.add(script)

    const rawJson = script.textContent ?? ''
    if (!rawJson.trim())
      return false
    let parsed: { integrity?: unknown, imports?: unknown, scopes?: unknown }
    try {
      parsed = JSON.parse(rawJson) as { integrity?: unknown, imports?: unknown, scopes?: unknown }
    }
    catch {
      return false
    }
    if (!parsed || typeof parsed !== 'object')
      return false

    if (parsed.integrity && typeof parsed.integrity === 'object' && !Array.isArray(parsed.integrity)) {
      for (const [rawKey, rawIntegrity] of Object.entries(parsed.integrity as Record<string, unknown>)) {
        if (typeof rawIntegrity !== 'string')
          continue
        const trimmedIntegrity = rawIntegrity.trim()
        if (!trimmedIntegrity)
          continue
        if (baseDrifted && isDotRelativeOnly(rawKey))
          snapshot.hasUncertainIntegrity = true
        try {
          const resolvedKey = new URL(rawKey, currentBaseUrl).href
          if (!snapshot.integrityByUrl.has(resolvedKey))
            snapshot.integrityByUrl.set(resolvedKey, trimmedIntegrity)
        }
        catch {}
      }
    }

    let changedMaps = false
    if (parsed.imports) {
      changedMaps = true
      const { uncertainDotRelative } = mergeNormalizedAddressMap(snapshot.importsMap, parsed.imports, currentBaseUrl, baseDrifted)
      if (uncertainDotRelative)
        snapshot.hasUncertainScopes = true
    }

    if (parsed.scopes && typeof parsed.scopes === 'object' && !Array.isArray(parsed.scopes)) {
      changedMaps = true
      for (const [rawScopePrefix, rawScopeMap] of Object.entries(parsed.scopes as Record<string, unknown>)) {
        if (baseDrifted && isDotRelativeOnly(rawScopePrefix))
          snapshot.hasUncertainScopes = true
        let resolvedPrefix: string
        try {
          resolvedPrefix = new URL(rawScopePrefix, currentBaseUrl).href
        }
        catch {
          continue
        }
        let scopeTarget = snapshot.scopesByPrefix.get(resolvedPrefix)
        if (!scopeTarget) {
          scopeTarget = new Map<string, string | null>()
          snapshot.scopesByPrefix.set(resolvedPrefix, scopeTarget)
        }
        const { uncertainDotRelative } = mergeNormalizedAddressMap(scopeTarget, rawScopeMap, currentBaseUrl, baseDrifted)
        if (uncertainDotRelative)
          snapshot.hasUncertainScopes = true
      }
    }
    return changedMaps
  }

  if (tag === 'LINK') {
    const link = el as HTMLLinkElement
    const relRaw = (link.getAttribute?.('rel') ?? link.rel ?? '').trim().toLowerCase()
    if (!relRaw.split(/\s+/).includes('modulepreload'))
      return false
    const rawIntegrity = (link.getAttribute?.('integrity') ?? (link as { integrity?: string }).integrity ?? '').trim()
    const rawHref = link.getAttribute?.('href') ?? link.href
    if (!rawIntegrity || !rawHref)
      return false
    if (baseDrifted && isDotRelativeOnly(rawHref))
      snapshot.hasUncertainIntegrity = true
    try {
      const resolvedHref = new URL(rawHref, currentBaseUrl).href
      if ((allowAttributeUpdate && link.isConnected) || !snapshot.integrityByUrl.has(resolvedHref))
        snapshot.integrityByUrl.set(resolvedHref, rawIntegrity)
    }
    catch {}
  }
  return false
}

/**
 * Capture and incrementally retain import-map integrity, top-level imports, and scope mappings
 * for `doc` so removed `<script type="importmap">` elements or subsequent SPA base changes
 * cannot silently lose registered hashes or scope rules.
 */
export function captureDocumentImportMapState(
  doc?: Document,
  baseOrigin?: string,
): DocumentImportMapSnapshot | null {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (!targetDoc || typeof targetDoc !== 'object')
    return null

  const currentBaseUrl = getDocumentBaseUrl(targetDoc, baseOrigin)
  const snapshots = getImportMapSnapshotsMap()
  let snapshot = snapshots.get(targetDoc)
  const isNewSnapshot = !snapshot
  if (!snapshot) {
    snapshot = {
      initialBaseURI: currentBaseUrl,
      seenScripts: new WeakSet<HTMLScriptElement>(),
      integrityByUrl: new Map<string, string>(),
      importsMap: new Map<string, string | null>(),
      scopesByPrefix: new Map<string, Map<string, string | null>>(),
      imports: [],
      scopes: [],
      hasAnyImportMap: false,
      hasUncertainIntegrity: false,
      hasUncertainScopes: false,
      policyListeners: new Set<() => void>(),
      lastNotifiedIntegritySignature: '0:',
    }
    snapshots.set(targetDoc, snapshot)
  }

  const baseDrifted = isSnapshotBaseDrifted(targetDoc, snapshot, currentBaseUrl)
  let changedMaps = false
  if (typeof targetDoc.getElementsByTagName === 'function') {
    for (const script of Array.from(targetDoc.getElementsByTagName('script'))) {
      if (ingestDocumentImportMapElement(script, snapshot, currentBaseUrl, baseDrifted, 'SCRIPT'))
        changedMaps = true
    }
    for (const link of Array.from(targetDoc.getElementsByTagName('link'))) {
      if (ingestDocumentImportMapElement(link, snapshot, currentBaseUrl, baseDrifted, 'LINK'))
        changedMaps = true
    }
  }

  if (changedMaps)
    syncSnapshotSortedMaps(snapshot)

  if (isNewSnapshot)
    snapshot.lastNotifiedIntegritySignature = getSnapshotIntegrityStateSignature(snapshot)
  else
    notifyPolicyListenersIfChanged(snapshot)

  if (!snapshot.observerAttached && typeof MutationObserver !== 'undefined' && targetDoc.documentElement) {
    snapshot.observerAttached = true
    const observer = new MutationObserver((records) => {
      const obsBaseUrl = getDocumentBaseUrl(targetDoc, baseOrigin)
      const obsDrifted = isSnapshotBaseDrifted(targetDoc, snapshot!, obsBaseUrl)
      let obsChangedMaps = false
      const visitNode = (node: Node, allowAttributeUpdate: boolean) => {
        if (typeof Element === 'undefined' || !(node instanceof Element))
          return
        if (ingestDocumentImportMapElement(node, snapshot!, obsBaseUrl, obsDrifted, undefined, allowAttributeUpdate))
          obsChangedMaps = true
        if (typeof node.querySelectorAll === 'function') {
          for (const nested of Array.from(node.querySelectorAll('script, link'))) {
            if (ingestDocumentImportMapElement(nested, snapshot!, obsBaseUrl, obsDrifted, undefined, allowAttributeUpdate))
              obsChangedMaps = true
          }
        }
      }
      for (const record of records) {
        if (record.type === 'attributes') {
          visitNode(record.target, true)
          continue
        }
        for (const node of Array.from(record.addedNodes))
          visitNode(node, false)
        for (const node of Array.from(record.removedNodes))
          visitNode(node, false)
      }
      if (obsChangedMaps)
        syncSnapshotSortedMaps(snapshot!)
      notifyPolicyListenersIfChanged(snapshot!)
    })
    observer.observe(targetDoc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['integrity', 'rel', 'href', 'type'],
    })
  }

  return snapshot
}

/**
 * Subscribe to DOM import-map and modulepreload integrity policy changes on `doc`.
 */
export function subscribeDocumentImportMapPolicyChanges(
  doc: Document | undefined,
  listener: () => void,
): () => void {
  const snapshot = captureDocumentImportMapState(doc)
  if (!snapshot)
    return () => {}
  snapshot.policyListeners.add(listener)
  return () => {
    snapshot.policyListeners.delete(listener)
  }
}

/**
 * Return true when an import map defines a top-level (or blob-scoped) mapping matching `url`
 * so Blob recovery refuses double-remapping a healthy dependency specifier.
 */
export function wouldImportMapRemapUrl(
  url: string,
  snapshot: DocumentImportMapSnapshot | null,
): boolean {
  if (!snapshot?.hasAnyImportMap)
    return false
  for (const [key] of snapshot.imports) {
    if (key === url || (key.endsWith('/') && url.startsWith(key)))
      return true
  }
  for (const scopeEntry of snapshot.scopes) {
    if (!scopeEntry.prefix.startsWith('blob:'))
      continue
    for (const [key] of scopeEntry.entries) {
      if (key === url || (key.endsWith('/') && url.startsWith(key)))
        return true
    }
  }
  return false
}

function resolvePrefixMatch(
  afterPrefix: string,
  address: string | null,
): { resolved: string | null, matched: boolean } {
  if (address === null)
    return { resolved: null, matched: true }
  try {
    const resolved = new URL(afterPrefix, address).href
    if (!resolved.startsWith(address))
      return { resolved: null, matched: true }
    return { resolved, matched: true }
  }
  catch {
    return { resolved: null, matched: true }
  }
}

function matchSpecifierMap(
  specifier: string,
  normalizedParentSpec: string | null,
  entries: Array<[string, string | null]>,
): { resolved: string | null, matched: boolean } | null {
  for (const [key, address] of entries) {
    if (key === specifier || (normalizedParentSpec && key === normalizedParentSpec))
      return { resolved: address, matched: true }
    if (key.endsWith('/')) {
      if (specifier.startsWith(key))
        return resolvePrefixMatch(specifier.slice(key.length), address)
      if (normalizedParentSpec && normalizedParentSpec.startsWith(key))
        return resolvePrefixMatch(normalizedParentSpec.slice(key.length), address)
    }
  }
  return null
}

/**
 * Resolve a module specifier using the HTML Standard import-map scopes and top-level imports tables
 * relative to `parentUrl` rather than a Blob recovery base URL.
 */
export function resolveImportMapBareSpecifier(
  specifier: string,
  parentUrl: string,
  snapshot: DocumentImportMapSnapshot,
): { resolved: string | null, matched: boolean } {
  let normalizedSpec: string | null = null
  if (isDotRelativeOrPathSpecifier(specifier)) {
    try {
      normalizedSpec = new URL(specifier, parentUrl).href
    }
    catch {}
  }
  for (const scopeEntry of snapshot.scopes) {
    if (
      scopeEntry.prefix === parentUrl
      || (scopeEntry.prefix.endsWith('/') && parentUrl.startsWith(scopeEntry.prefix))
    ) {
      const hit = matchSpecifierMap(specifier, normalizedSpec, scopeEntry.entries)
      if (hit)
        return hit
    }
  }
  const topHit = matchSpecifierMap(specifier, normalizedSpec, snapshot.imports)
  return topHit ?? { resolved: null, matched: false }
}

/**
 * Canonicalize an integrity-map module URL and strip retry query parameters cleanly.
 */
export function canonicalizeIntegrityUrl(url: string, baseOrigin?: string): string {
  const resolvedOrigin = getDefaultOrigin(baseOrigin)
  try {
    const parsed = resolvedOrigin ? new URL(url, resolvedOrigin) : new URL(url)
    return stripLazyRetryFromUrl(parsed)
  }
  catch {
    return url
  }
}

/**
 * Normalize whitespace-separated SRI hash tokens canonically into sorted unique tokens.
 */
export function normalizeIntegrityTokens(raw: string): string {
  return Array.from(new Set(raw.trim().split(/\s+/).filter(Boolean))).sort().join(' ')
}

/**
 * Canonicalize keys and deduplicate first-wins SRI entries across both `Map` and object inputs.
 */
export function normalizeAuthoritativeIntegrityMap(
  integrityMap?: ReadonlyMap<string, string> | Record<string, string>,
  baseOrigin?: string,
): Map<string, string> | null {
  if (!integrityMap)
    return null
  const normalized = new Map<string, string>()
  const entries = typeof (integrityMap as ReadonlyMap<string, string>).entries === 'function'
    ? (integrityMap as ReadonlyMap<string, string>).entries()
    : Object.entries(integrityMap as Record<string, string>)
  for (const [rawKey, rawVal] of entries) {
    if (typeof rawVal !== 'string')
      continue
    const trimmed = rawVal.trim()
    if (!trimmed)
      continue
    const canonicalKey = canonicalizeIntegrityUrl(rawKey, baseOrigin || undefined)
    if (!normalized.has(canonicalKey))
      normalized.set(canonicalKey, normalizeIntegrityTokens(trimmed))
  }
  return normalized
}

/**
 * Serialize the effective subresource integrity policy (authoritative map + captured DOM/import-map metadata)
 * so module recovery and component caching agree on policy equivalence.
 */
export function getEffectiveIntegrityPolicyKey(
  integrityMap?: ReadonlyMap<string, string> | Record<string, string>,
  doc?: Document,
  baseOrigin?: string,
): string {
  const parts: string[] = []
  const normalizedMap = normalizeAuthoritativeIntegrityMap(integrityMap, baseOrigin)
  if (normalizedMap) {
    const normalized = Array.from(normalizedMap.entries())
      .map(([key, val]) => `${key}=${val}`)
      .sort()
    parts.push(`m:${normalized.join(',')}`)
  }
  else {
    parts.push('m:none')
  }
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined)
  if (targetDoc) {
    const snapshot = captureDocumentImportMapState(targetDoc, baseOrigin)
    if (snapshot) {
      const domEntries = Array.from(snapshot.integrityByUrl.entries())
        .map(([url, raw]) => `${url}=${normalizeIntegrityTokens(raw)}`)
        .sort()
      if (domEntries.length > 0)
        parts.push(`d:${domEntries.join(',')}`)
      if (snapshot.hasUncertainIntegrity)
        parts.push('u:1')
    }
  }
  return parts.join('\n')
}

/**
 * Provide a boot-time authoritative SRI map for `ValaxyLazyViewport` so normal sites
 * without an importmap remain retryable while preserving fail-closed behavior on uncertain state
 * and letting user `setupMain` plugins override the key beforehand.
 */
export function provideDefaultLazyIntegrityMap(
  app: {
    provide: <T>(key: InjectionKey<T>, value: T) => unknown
    _context?: { provides?: Record<PropertyKey, unknown> }
  },
  snapshot: DocumentImportMapSnapshot | null,
): boolean {
  if (!snapshot || snapshot.hasUncertainIntegrity)
    return false
  const provides = app._context?.provides
  if (provides && Object.hasOwn(provides, VALAXY_LAZY_INTEGRITY_MAP_KEY))
    return false
  app.provide(VALAXY_LAZY_INTEGRITY_MAP_KEY, new Map(snapshot.integrityByUrl))
  return true
}

if (typeof document !== 'undefined')
  captureDocumentImportMapState(document)
