import type { WalineOptions } from '../types'
import { effectScope, watch } from 'vue'

type WalineCounterKind = 'pageview' | 'comment'

export type WalineSyncOutcome = 'none' | 'ok' | 'partial' | 'failed' | 'aborted'

interface WalineAppLike {
  onUnmount?: (cb: () => void) => void
  config?: {
    globalProperties?: {
      $router?: {
        afterEach?: (guard: () => void) => () => void
      }
    }
  }
}

interface WalineRouteLike {
  path?: string
}

interface ActiveWalineSyncEntry {
  refs: number
  ownerApps: Set<object>
  releaseScheduled: boolean
  visitPath: string
  controller: AbortController
  cancelled: boolean
  state: 'pending' | Exclude<WalineSyncOutcome, 'none'>
  primaryReadOnlyAttempted: boolean
  selectors: Map<string, number>
  lastValues: Map<string, string>
  pendingLookupPaths: Set<string>
  settlement: Promise<WalineSyncOutcome>
  resolveSettlement: (outcome: WalineSyncOutcome) => void
}

const activePageviewSyncs = new Map<string, ActiveWalineSyncEntry>()
const activeCommentSyncs = new Map<string, ActiveWalineSyncEntry>()
const appVisitTrackers = new WeakMap<object, {
  getVisitPath: () => string
  syncVisitPath: () => void
  stop: () => void
}>()

function normalizeVisitPath(path?: string): string {
  if (!path)
    return ''
  return path.replace(/\/$/u, '') || '/'
}

function getCounterKey(
  kind: WalineCounterKind,
  serverURL: string,
  path: string,
  selector?: string,
  visitPath?: string,
): string {
  const normalizedServerURL = normalizeWalineServerURL(serverURL)
  const visitKey = visitPath || path
  // Key pageview claims by `(serverURL, visitPath, path)` visit identity so selector/option updates on the same visit cannot duplicate POST increments.
  return kind === 'pageview'
    ? `${normalizedServerURL}|${visitKey}|${path}`
    : `${normalizedServerURL}|${visitKey}|${path}|${selector ?? ''}`
}

function getSyncMap(kind: WalineCounterKind): Map<string, ActiveWalineSyncEntry> {
  return kind === 'pageview' ? activePageviewSyncs : activeCommentSyncs
}

/**
 * Canonicalize a Waline `serverURL` so trailing slashes, protocol-relative URLs,
 * or scheme/host casing never split ownership keys or request URLs.
 */
export function normalizeWalineServerURL(serverURL: string): string {
  const trimmed = serverURL.trim()
  if (!trimmed)
    return ''
  const pageProtocol = typeof window !== 'undefined' && /^https?:$/iu.test(window.location?.protocol ?? '')
    ? window.location.protocol
    : 'https:'
  const withProtocol = trimmed.startsWith('//')
    ? `${pageProtocol}${trimmed}`
    : (/^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`)
  try {
    const parsed = new URL(withProtocol)
    const cleanPath = parsed.pathname.replace(/\/+$/u, '')
    return `${parsed.origin}${cleanPath}`
  }
  catch {
    return withProtocol.replace(/\/+$/u, '')
  }
}

function normalizeApiBase(serverURL: string): string {
  const normalized = normalizeWalineServerURL(serverURL)
  return normalized ? `${normalized}/api/` : '/api/'
}

function decodeWalinePath(path: string): string {
  try {
    return decodeURI(path)
  }
  catch {
    return path
  }
}

function resolveWalineLang(options: WalineOptions): string {
  if (typeof options.lang === 'string' && options.lang)
    return options.lang
  if (typeof navigator !== 'undefined' && navigator.language)
    return navigator.language
  return 'en'
}

function getElementTargetPath(el: HTMLElement, defaultPath: string): string {
  const dataPath = el.dataset.path
  return dataPath && dataPath.length > 0 ? dataPath : defaultPath
}

function writeCounterValues(
  selector: string,
  values: ReadonlyMap<string, string>,
  defaultPath: string,
): void {
  if (typeof document === 'undefined' || values.size === 0)
    return
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    if (!el.isConnected)
      continue
    const value = values.get(getElementTargetPath(el, defaultPath))
    if (value !== undefined && el.textContent !== value)
      el.textContent = value
  }
}

function attachSelector(entry: ActiveWalineSyncEntry, selector: string): () => void {
  entry.selectors.set(selector, (entry.selectors.get(selector) ?? 0) + 1)
  let detached = false
  return () => {
    if (detached)
      return
    detached = true
    const next = (entry.selectors.get(selector) ?? 0) - 1
    if (next <= 0)
      entry.selectors.delete(selector)
    else
      entry.selectors.set(selector, next)
  }
}

function writeCounterValuesToEntry(
  entry: ActiveWalineSyncEntry,
  values: ReadonlyMap<string, string>,
  defaultPath: string,
): void {
  if (values.size === 0)
    return
  for (const selector of entry.selectors.keys())
    writeCounterValues(selector, values, defaultPath)
}

function collectDistinctTargetPaths(selector: string, primaryPath: string): { hasPrimary: boolean, otherPaths: string[] } {
  if (typeof document === 'undefined')
    return { hasPrimary: false, otherPaths: [] }
  let hasPrimary = false
  const seenOther = new Set<string>()
  const otherPaths: string[] = []
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    if (!el.isConnected)
      continue
    const targetPath = getElementTargetPath(el, primaryPath)
    if (targetPath === primaryPath) {
      hasPrimary = true
    }
    else if (!seenOther.has(targetPath)) {
      seenOther.add(targetPath)
      otherPaths.push(targetPath)
    }
  }
  return { hasPrimary, otherPaths }
}

function settleEntry(
  kind: WalineCounterKind,
  entry: ActiveWalineSyncEntry,
  map: Map<string, ActiveWalineSyncEntry>,
  key: string,
  outcome: Exclude<WalineSyncOutcome, 'none'>,
): void {
  if (entry.state !== 'pending')
    return
  entry.state = outcome
  if (outcome === 'aborted')
    entry.cancelled = true
  // Retain failed pageview claims until visit exit because a dropped POST response may still have incremented server-side.
  if ((outcome === 'aborted' || (kind === 'comment' && outcome === 'failed')) && map.get(key) === entry)
    map.delete(key)
  entry.resolveSettlement(outcome)
}

function abortSyncEntry(
  kind: WalineCounterKind,
  entry: ActiveWalineSyncEntry,
  map: Map<string, ActiveWalineSyncEntry>,
  key: string,
): void {
  entry.cancelled = true
  entry.controller.abort()
  if (map.get(key) === entry)
    map.delete(key)
  settleEntry(kind, entry, map, key, 'aborted')
}

function releaseWalineRouteVisitsForApp(app: object, visitPath?: string) {
  for (const [key, entry] of activePageviewSyncs.entries()) {
    if (!entry.ownerApps.has(app))
      continue
    if (visitPath !== undefined && entry.visitPath !== visitPath)
      continue
    entry.ownerApps.delete(app)
    if (entry.refs <= 0 && entry.ownerApps.size === 0)
      abortSyncEntry('pageview', entry, activePageviewSyncs, key)
  }
}

function hasLiveAppVisitOwner(entry: ActiveWalineSyncEntry): boolean {
  for (const app of Array.from(entry.ownerApps)) {
    const tracker = appVisitTrackers.get(app)
    if (!tracker) {
      entry.ownerApps.delete(app)
      continue
    }
    tracker.syncVisitPath()
    if (tracker.getVisitPath() !== entry.visitPath)
      entry.ownerApps.delete(app)
  }
  return entry.ownerApps.size > 0
}

function attachAppVisitOwner(entry: ActiveWalineSyncEntry, ownerApp?: object) {
  if (!ownerApp || !entry.visitPath)
    return
  const tracker = appVisitTrackers.get(ownerApp)
  if (!tracker)
    return
  tracker.syncVisitPath()
  if (tracker.getVisitPath() === entry.visitPath)
    entry.ownerApps.add(ownerApp)
}

/**
 * Bind Waline pageview visit ownership to the active Vue app instance and route path
 * so unmounting a comment host (e.g. toggling `comment.enable` off/on) keeps the visit claim
 * alive on the same route, while releasing it on route exit or app unmount.
 */
export function bindWalineAppVisitScope(
  app: WalineAppLike | null | undefined,
  route: WalineRouteLike | null | undefined,
): object | undefined {
  if (!app || !route || typeof app !== 'object')
    return undefined
  const existing = appVisitTrackers.get(app)
  if (existing) {
    existing.syncVisitPath()
    return app
  }

  let currentVisitPath = normalizeVisitPath(route.path)
  const syncVisitPath = () => {
    const nextVisitPath = normalizeVisitPath(route.path)
    if (nextVisitPath === currentVisitPath)
      return
    const prevVisitPath = currentVisitPath
    currentVisitPath = nextVisitPath
    if (prevVisitPath)
      releaseWalineRouteVisitsForApp(app, prevVisitPath)
  }

  const scope = effectScope(true)
  scope.run(() => {
    watch(
      () => normalizeVisitPath(route.path),
      () => syncVisitPath(),
      { flush: 'sync' },
    )
  })
  const removeAfterEach = app.config?.globalProperties?.$router?.afterEach?.(() => {
    syncVisitPath()
  })

  let stopped = false
  const stop = () => {
    if (stopped)
      return
    stopped = true
    removeAfterEach?.()
    scope.stop()
    appVisitTrackers.delete(app)
    releaseWalineRouteVisitsForApp(app)
  }

  appVisitTrackers.set(app, {
    getVisitPath: () => currentVisitPath,
    syncVisitPath,
    stop,
  })
  app.onUnmount?.(stop)
  return app
}

function releaseSyncEntry(
  kind: WalineCounterKind,
  entry: ActiveWalineSyncEntry,
  map: Map<string, ActiveWalineSyncEntry>,
  key: string,
): void {
  entry.refs -= 1
  if (entry.refs > 0)
    return
  if (kind !== 'pageview') {
    abortSyncEntry(kind, entry, map, key)
    return
  }
  if (hasLiveAppVisitOwner(entry))
    return
  if (entry.releaseScheduled)
    return
  entry.releaseScheduled = true
  // Defer pageview teardown by one microtask so owners switching in the same Vue update keep the visit claim alive.
  queueMicrotask(() => {
    entry.releaseScheduled = false
    if (entry.refs > 0 || hasLiveAppVisitOwner(entry) || entry.cancelled || map.get(key) !== entry)
      return
    abortSyncEntry('pageview', entry, map, key)
  })
}

function isEntryVisitClaimAlive(kind: WalineCounterKind, entry: ActiveWalineSyncEntry | undefined): boolean {
  if (!entry || entry.cancelled || entry.state === 'aborted')
    return false
  if (entry.refs > 0)
    return true
  return kind === 'pageview' && hasLiveAppVisitOwner(entry)
}

function hasActiveSync(
  kind: WalineCounterKind,
  serverURL: string,
  path: string,
  selector?: string,
  visitPath?: string,
): boolean {
  const entry = getSyncMap(kind).get(getCounterKey(kind, serverURL, path, selector, visitPath))
  return Boolean(isEntryVisitClaimAlive(kind, entry) && entry && entry.state !== 'failed')
}

async function waitForActiveSync(
  kind: WalineCounterKind,
  serverURL: string,
  path: string,
  selector?: string,
  signal?: AbortSignal,
  visitPath?: string,
): Promise<WalineSyncOutcome> {
  if (signal?.aborted)
    return 'aborted'
  const entry = getSyncMap(kind).get(getCounterKey(kind, serverURL, path, selector, visitPath))
  if (!entry)
    return 'none'
  if (entry.cancelled || entry.state === 'aborted')
    return 'aborted'
  if (!isEntryVisitClaimAlive(kind, entry))
    return 'none'
  const effectiveSelector = selector || (kind === 'pageview' ? '.waline-pageview-count' : '.waline-comment-count')
  const detachSelector = entry.state === 'pending' ? attachSelector(entry, effectiveSelector) : undefined
  if (!signal) {
    try {
      return await entry.settlement
    }
    finally {
      detachSelector?.()
    }
  }
  return await new Promise<WalineSyncOutcome>((resolve) => {
    let settled = false
    const onAbort = () => {
      if (settled)
        return
      settled = true
      detachSelector?.()
      resolve('aborted')
    }
    const finish = (outcome: WalineSyncOutcome) => {
      if (settled)
        return
      settled = true
      signal.removeEventListener('abort', onAbort)
      detachSelector?.()
      resolve(outcome)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    void entry.settlement.then(finish)
  })
}

function reconcileCounters(
  kind: WalineCounterKind,
  defaultSelector: string,
  serverURL: string,
  path: string,
  customSelector?: string,
  visitPath?: string,
  requireMatch = false,
): boolean {
  if (typeof document === 'undefined')
    return !requireMatch
  const selector = customSelector || defaultSelector
  const rawEntry = getSyncMap(kind).get(getCounterKey(kind, serverURL, path, customSelector, visitPath))
  const entry = isEntryVisitClaimAlive(kind, rawEntry) ? rawEntry : undefined
  let allCovered = true
  let matchedCount = 0
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    if (!el.isConnected)
      continue
    matchedCount += 1
    const targetPath = getElementTargetPath(el, path)
    const cached = entry?.lastValues.get(targetPath)
    if (cached !== undefined) {
      if (el.textContent !== cached)
        el.textContent = cached
    }
    else {
      allCovered = false
    }
  }
  return allCovered && (!requireMatch || matchedCount > 0)
}

/**
 * Return true while header metadata is actively syncing a Waline pageview counter for this visit.
 */
export function hasActiveWalinePageviewSync(
  serverURL: string,
  path: string,
  selector?: string,
  visitPath?: string,
): boolean {
  return hasActiveSync('pageview', serverURL, path, selector, visitPath)
}

/**
 * Return true while header metadata is actively syncing a Waline comment counter for this visit.
 */
export function hasActiveWalineCommentSync(
  serverURL: string,
  path: string,
  selector?: string,
  visitPath?: string,
): boolean {
  return hasActiveSync('comment', serverURL, path, selector, visitPath)
}

/**
 * Await the active header pageview counter sync outcome so the comment client can avoid double-counting on success or fall back cleanly on failure.
 */
export function waitForActiveWalinePageviewSync(
  serverURL: string,
  path: string,
  selector?: string,
  signal?: AbortSignal,
  visitPath?: string,
): Promise<WalineSyncOutcome> {
  return waitForActiveSync('pageview', serverURL, path, selector, signal, visitPath)
}

/**
 * Await the active header comment counter sync outcome so the comment client can fall back cleanly on failure.
 */
export function waitForActiveWalineCommentSync(
  serverURL: string,
  path: string,
  selector?: string,
  signal?: AbortSignal,
  visitPath?: string,
): Promise<WalineSyncOutcome> {
  return waitForActiveSync('comment', serverURL, path, selector, signal, visitPath)
}

/**
 * Reconcile connected Waline pageview spans against cached header sync values.
 * Returns `true` when every connected counter span has a cached value; `false` when newly matched paths need a read-only fetch.
 */
export function reconcileWalinePageviewCounters(
  serverURL: string,
  path: string,
  selector?: string,
  visitPath?: string,
  requireMatch = false,
): boolean {
  return reconcileCounters('pageview', '.waline-pageview-count', serverURL, path, selector, visitPath, requireMatch)
}

/**
 * Reconcile connected Waline comment count spans against cached header sync values.
 * Returns `true` when every connected counter span has a cached value; `false` when newly matched paths need a fetch.
 */
export function reconcileWalineCommentCounters(
  serverURL: string,
  path: string,
  selector?: string,
  visitPath?: string,
): boolean {
  return reconcileCounters('comment', '.waline-comment-count', serverURL, path, selector, visitPath)
}

/**
 * Retain all active pageview visit claims matching `visitPath` across providers or custom client overrides
 * so temporary toggles or swaps do not release visit ownership before navigating away from the route.
 */
export function retainWalinePageviewVisitsForRoute(visitPath: string, ownerApp?: object): (() => void) | undefined {
  if (!visitPath)
    return undefined
  const map = getSyncMap('pageview')
  const retainedReleases: Array<() => void> = []
  for (const [key, entry] of map.entries()) {
    if (entry.visitPath !== visitPath || entry.cancelled || entry.state === 'aborted')
      continue
    entry.refs += 1
    attachAppVisitOwner(entry, ownerApp)
    let released = false
    retainedReleases.push(() => {
      if (released)
        return
      released = true
      releaseSyncEntry('pageview', entry, map, key)
    })
  }
  if (retainedReleases.length === 0)
    return undefined
  let cleaned = false
  return () => {
    if (cleaned)
      return
    cleaned = true
    while (retainedReleases.length > 0)
      retainedReleases.pop()?.()
  }
}

/**
 * Retain an existing pageview visit claim without binding any counter selector so stale selectors
 * can detach immediately across option updates while preserving single-increment visit ownership.
 */
export function retainWalinePageviewVisit(
  serverURL: string,
  path: string,
  visitPath?: string,
  ownerApp?: object,
): (() => void) | undefined {
  if (!serverURL)
    return undefined
  const map = getSyncMap('pageview')
  const key = getCounterKey('pageview', serverURL, path, undefined, visitPath)
  const existing = map.get(key)
  if (!existing || existing.cancelled || existing.state === 'aborted')
    return undefined
  existing.refs += 1
  attachAppVisitOwner(existing, ownerApp)
  let released = false
  return () => {
    if (released)
      return
    released = true
    releaseSyncEntry('pageview', existing, map, key)
  }
}

/**
 * Load and invoke Waline's lightweight counter helpers independently of the full comment UI.
 * Ownership claims are registered synchronously and bound to abortable requests + active DOM spans.
 */
export function syncWalineMetaCounts(options: WalineOptions, path: string, visitPath?: string, ownerApp?: object): () => void {
  if (typeof window === 'undefined' || !options.serverURL)
    return () => {}

  const apiBase = normalizeApiBase(options.serverURL)
  const lang = resolveWalineLang(options)
  const releaseCallbacks: Array<() => void> = []

  const startSync = (
    kind: WalineCounterKind,
    defaultSelector: string,
    customSelector: string | undefined,
    runner: (
      entry: ActiveWalineSyncEntry,
      selector: string,
      map: Map<string, ActiveWalineSyncEntry>,
      key: string,
      reconcileAttachedSelectors: (targetEntry: ActiveWalineSyncEntry, excludePaths?: ReadonlySet<string>) => void,
    ) => void,
    requireDomTarget: boolean,
  ) => {
    const selector = customSelector || defaultSelector
    const map = getSyncMap(kind)
    const key = getCounterKey(kind, options.serverURL, path, customSelector, visitPath)

    const fetchReadOnlyPaths = (targetEntry: ActiveWalineSyncEntry, missingPaths: string[]) => {
      if (missingPaths.length === 0)
        return
      const pathsToFetch = missingPaths.filter(p => !targetEntry.pendingLookupPaths.has(p))
      if (pathsToFetch.length === 0)
        return
      for (const p of pathsToFetch)
        targetEntry.pendingLookupPaths.add(p)

      const url = kind === 'pageview'
        ? `${apiBase}article?path=${encodeURIComponent(pathsToFetch.join(','))}&type=time&lang=${encodeURIComponent(lang)}`
        : `${apiBase}comment?type=count&url=${encodeURIComponent(pathsToFetch.map(decodeWalinePath).join(','))}&lang=${encodeURIComponent(lang)}`

      void fetch(url, { signal: targetEntry.controller.signal })
        .then(async (res) => {
          if (!res.ok)
            throw new Error(`Get counter failed (${res.status})`)
          return await res.json() as { errno?: number, errmsg?: string, data?: Array<number | { time?: number }> }
        })
        .then((payload) => {
          if (payload && typeof payload === 'object' && payload.errno)
            throw new TypeError(`Get counter failed with ${payload.errno}: ${payload.errmsg ?? ''}`)
          if (targetEntry.cancelled || targetEntry.controller.signal.aborted || map.get(key) !== targetEntry)
            return
          const rows = Array.isArray(payload?.data) ? payload.data : []
          const updates = new Map<string, string>()
          for (let i = 0; i < pathsToFetch.length; i += 1) {
            const targetPath = pathsToFetch[i]
            const item = rows[i]
            const count = typeof item === 'number' ? item : item?.time
            if (typeof count === 'number') {
              const text = String(count)
              targetEntry.lastValues.set(targetPath, text)
              updates.set(targetPath, text)
            }
          }
          writeCounterValuesToEntry(targetEntry, updates, path)
        })
        .catch(() => {})
        .finally(() => {
          for (const p of pathsToFetch)
            targetEntry.pendingLookupPaths.delete(p)
        })
    }

    const reconcileAttachedSelectors = (targetEntry: ActiveWalineSyncEntry, excludePaths?: ReadonlySet<string>) => {
      if (targetEntry.cancelled || targetEntry.controller.signal.aborted || map.get(key) !== targetEntry || typeof document === 'undefined')
        return
      const missingPaths = new Set<string>()
      let includePrimaryOnce = false
      for (const attachedSelector of targetEntry.selectors.keys()) {
        for (const el of document.querySelectorAll<HTMLElement>(attachedSelector)) {
          if (!el.isConnected)
            continue
          const targetPath = getElementTargetPath(el, path)
          const cachedValue = targetEntry.lastValues.get(targetPath)
          if (cachedValue !== undefined) {
            if (el.textContent !== cachedValue)
              el.textContent = cachedValue
          }
          else if (!excludePaths?.has(targetPath)) {
            if (targetEntry.state === 'failed' && targetPath === path) {
              if (targetEntry.primaryReadOnlyAttempted)
                continue
              includePrimaryOnce = true
            }
            missingPaths.add(targetPath)
          }
        }
      }
      if (includePrimaryOnce)
        targetEntry.primaryReadOnlyAttempted = true
      fetchReadOnlyPaths(targetEntry, [...missingPaths])
    }

    const existing = map.get(key)
    const canReuseExisting = Boolean(
      existing
      && !existing.cancelled
      && existing.state !== 'aborted'
      && (kind === 'pageview' || existing.state !== 'failed'),
    )
    if (canReuseExisting && existing) {
      existing.refs += 1
      if (kind === 'pageview')
        attachAppVisitOwner(existing, ownerApp)
      const detachSelector = attachSelector(existing, selector)
      writeCounterValues(selector, existing.lastValues, path)
      if (existing.state === 'ok' || existing.state === 'partial' || (kind === 'pageview' && existing.state === 'failed')) {
        const { hasPrimary, otherPaths } = collectDistinctTargetPaths(selector, path)
        const allowPrimaryOnFailed = existing.state === 'failed'
          && hasPrimary
          && !existing.lastValues.has(path)
          && !existing.primaryReadOnlyAttempted
        if (allowPrimaryOnFailed)
          existing.primaryReadOnlyAttempted = true
        const matchedPaths = existing.state === 'failed'
          ? [...(allowPrimaryOnFailed ? [path] : []), ...otherPaths]
          : [...(hasPrimary ? [path] : []), ...otherPaths]
        const missingPaths = matchedPaths.filter(p => !existing.lastValues.has(p))
        fetchReadOnlyPaths(existing, missingPaths)
      }
      let released = false
      releaseCallbacks.push(() => {
        if (released)
          return
        released = true
        detachSelector()
        releaseSyncEntry(kind, existing, map, key)
      })
      return
    }

    if (requireDomTarget && typeof document !== 'undefined') {
      const { hasPrimary, otherPaths } = collectDistinctTargetPaths(selector, path)
      if (!hasPrimary && otherPaths.length === 0)
        return
    }

    let resolveSettlement!: (outcome: WalineSyncOutcome) => void
    const settlement = new Promise<WalineSyncOutcome>((res) => {
      resolveSettlement = res
    })
    const entry: ActiveWalineSyncEntry = {
      refs: 1,
      ownerApps: new Set(),
      releaseScheduled: false,
      visitPath: visitPath || path,
      controller: new AbortController(),
      cancelled: false,
      state: 'pending',
      primaryReadOnlyAttempted: false,
      selectors: new Map(),
      lastValues: new Map(),
      pendingLookupPaths: new Set(),
      settlement,
      resolveSettlement,
    }
    if (kind === 'pageview')
      attachAppVisitOwner(entry, ownerApp)
    const detachSelector = attachSelector(entry, selector)
    map.set(key, entry)

    let released = false
    releaseCallbacks.push(() => {
      if (released)
        return
      released = true
      detachSelector()
      releaseSyncEntry(kind, entry, map, key)
    })

    runner(entry, selector, map, key, reconcileAttachedSelectors)
  }

  if (options.pageview) {
    const customSelector = typeof options.pageview === 'string' ? options.pageview : undefined
    startSync('pageview', '.waline-pageview-count', customSelector, (entry, selector, map, key, reconcileAttachedSelectors) => {
      const { otherPaths } = collectDistinctTargetPaths(selector, path)
      let primarySucceeded = false

      const primaryTask = fetch(`${apiBase}article?lang=${encodeURIComponent(lang)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, type: 'time', action: 'inc' }),
        signal: entry.controller.signal,
      })
        .then(async (res) => {
          if (!res.ok)
            throw new Error(`Update counter failed (${res.status})`)
          return await res.json() as { errno?: number, errmsg?: string, data?: Array<number | { time?: number }> }
        })
        .then((payload) => {
          if (payload && typeof payload === 'object' && payload.errno)
            throw new TypeError(`Update counter failed with ${payload.errno}: ${payload.errmsg ?? ''}`)
          if (entry.cancelled || entry.controller.signal.aborted || map.get(key) !== entry)
            return
          primarySucceeded = true
          const first = Array.isArray(payload?.data) ? payload.data[0] : undefined
          const count = typeof first === 'number' ? first : first?.time
          if (typeof count === 'number') {
            const text = String(count)
            entry.lastValues.set(path, text)
            writeCounterValuesToEntry(entry, new Map([[path, text]]), path)
          }
        })

      const secondaryTask = otherPaths.length > 0
        ? fetch(
            `${apiBase}article?path=${encodeURIComponent(otherPaths.join(','))}&type=time&lang=${encodeURIComponent(lang)}`,
            { signal: entry.controller.signal },
          )
            .then(async (res) => {
              if (!res.ok)
                throw new Error(`Get counter failed (${res.status})`)
              return await res.json() as { errno?: number, errmsg?: string, data?: Array<number | { time?: number }> }
            })
            .then((payload) => {
              if (payload && typeof payload === 'object' && payload.errno)
                throw new TypeError(`Get counter failed with ${payload.errno}: ${payload.errmsg ?? ''}`)
              if (entry.cancelled || entry.controller.signal.aborted || map.get(key) !== entry)
                return
              const rows = Array.isArray(payload?.data) ? payload.data : []
              const updates = new Map<string, string>()
              for (let i = 0; i < otherPaths.length; i += 1) {
                const targetPath = otherPaths[i]
                const item = rows[i]
                const count = typeof item === 'number' ? item : item?.time
                if (typeof count === 'number') {
                  const text = String(count)
                  entry.lastValues.set(targetPath, text)
                  updates.set(targetPath, text)
                }
              }
              writeCounterValuesToEntry(entry, updates, path)
            })
        : Promise.resolve()

      void Promise.allSettled([primaryTask, secondaryTask])
        .then(([primaryResult, secondaryResult]) => {
          if (entry.cancelled || entry.controller.signal.aborted || map.get(key) !== entry) {
            settleEntry('pageview', entry, map, key, 'aborted')
            return
          }
          if (primaryResult.status === 'fulfilled' && secondaryResult.status === 'fulfilled') {
            settleEntry('pageview', entry, map, key, 'ok')
            reconcileAttachedSelectors(entry)
            return
          }
          if (primarySucceeded) {
            // Keep the visit increment claim alive so deferred WalineClient recovers via read-only GET (`update: false`).
            settleEntry('pageview', entry, map, key, 'partial')
            reconcileAttachedSelectors(entry, new Set(otherPaths))
            return
          }
          settleEntry('pageview', entry, map, key, 'failed')
          reconcileAttachedSelectors(entry, new Set(otherPaths))
        })
    }, false)
  }

  if (options.comment) {
    const customSelector = typeof options.comment === 'string' ? options.comment : undefined
    startSync('comment', '.waline-comment-count', customSelector, (entry, selector, map, key, reconcileAttachedSelectors) => {
      const { hasPrimary, otherPaths } = collectDistinctTargetPaths(selector, path)
      const targetPaths = [...(hasPrimary ? [path] : []), ...otherPaths]
      if (targetPaths.length === 0) {
        settleEntry('comment', entry, map, key, 'ok')
        return
      }

      const encodedUrls = encodeURIComponent(targetPaths.map(decodeWalinePath).join(','))
      void fetch(`${apiBase}comment?type=count&url=${encodedUrls}&lang=${encodeURIComponent(lang)}`, {
        signal: entry.controller.signal,
      })
        .then(async (res) => {
          if (!res.ok)
            throw new Error(`Get comment count failed (${res.status})`)
          return await res.json() as { errno?: number, errmsg?: string, data?: number[] }
        })
        .then((payload) => {
          if (payload && typeof payload === 'object' && payload.errno)
            throw new TypeError(`Get comment count failed with ${payload.errno}: ${payload.errmsg ?? ''}`)
          if (entry.cancelled || entry.controller.signal.aborted || map.get(key) !== entry) {
            settleEntry('comment', entry, map, key, 'aborted')
            return
          }
          const rows = Array.isArray(payload?.data) ? payload.data : []
          const updates = new Map<string, string>()
          for (let i = 0; i < targetPaths.length; i += 1) {
            const targetPath = targetPaths[i]
            const count = rows[i]
            if (typeof count === 'number') {
              const text = String(count)
              entry.lastValues.set(targetPath, text)
              updates.set(targetPath, text)
            }
          }
          writeCounterValuesToEntry(entry, updates, path)
          settleEntry('comment', entry, map, key, 'ok')
          reconcileAttachedSelectors(entry)
        })
        .catch(() => {
          if (entry.cancelled || entry.controller.signal.aborted) {
            settleEntry('comment', entry, map, key, 'aborted')
            return
          }
          settleEntry('comment', entry, map, key, 'failed')
        })
    }, true)
  }

  return () => {
    while (releaseCallbacks.length)
      releaseCallbacks.pop()?.()
  }
}
