<script lang="ts" setup>
import type { WalineInitOptions } from '@waline/client'
import type { WalineOptions } from '../types'
import { commentCount, init, pageviewCount } from '@waline/client'
import walineStyleUrl from '@waline/client/waline.css?url'

import { useAppStore } from 'valaxy'
import { computed, getCurrentInstance, nextTick, onMounted, onUnmounted, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useRoute } from 'vue-router'
import {
  bindWalineAppVisitScope,
  normalizeWalineServerURL,
  reconcileWalineCommentCounters,
  reconcileWalinePageviewCounters,
  retainWalinePageviewVisit,
  syncWalineMetaCounts,
  waitForActiveWalineCommentSync,
  waitForActiveWalinePageviewSync,
} from '../client/meta'
import { getEmojis } from '../utils'

const props = defineProps<{
  options: WalineOptions
}>()

const WALINE_STYLE_ATTR = 'data-valaxy-waline-style'
const STYLE_LOAD_TIMEOUT_MS = 5000

function matchesStyleHref(link: HTMLLinkElement, url: string, resolvedUrl?: string): boolean {
  if (link.getAttribute('href') === url)
    return true
  return resolvedUrl ? link.href === resolvedUrl : false
}

function applyCspNonce(link: HTMLLinkElement): void {
  if (link.nonce || link.getAttribute('nonce'))
    return
  const cspNonceMeta = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')
  const cspNonce = cspNonceMeta?.nonce || cspNonceMeta?.getAttribute('nonce')
  if (cspNonce) {
    link.setAttribute('nonce', cspNonce)
    link.nonce = cspNonce
  }
}

function positionBeforeSiteStyles(link: HTMLLinkElement): void {
  const firstStyle = document.head.querySelector('link[rel="stylesheet"], style')
  const isAfterFirstStyle = Boolean(
    firstStyle
    && firstStyle !== link
    && (firstStyle.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING),
  )
  if (!link.isConnected || isAfterFirstStyle)
    document.head.insertBefore(link, firstStyle)
}

function ensureWalineStyle(): Promise<void> {
  if (typeof document === 'undefined' || !walineStyleUrl)
    return Promise.resolve()

  let resolvedUrl: string | undefined
  try {
    resolvedUrl = new URL(walineStyleUrl, document.baseURI).href
  }
  catch {}

  const managed = document.head.querySelector<HTMLLinkElement>(`link[${WALINE_STYLE_ATTR}]`)
  const discovered = managed
    ?? Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
      .find(candidate => matchesStyleHref(candidate, walineStyleUrl, resolvedUrl))

  // An unmanaged link (e.g. from SSG preload) with null `.sheet` may have already
  // failed before mount and missed its `error` event. Reuse it when loaded; otherwise
  // replace it with a fresh managed link so load/error listeners settle reliably.
  const canReuseUnmanaged = Boolean(discovered && !managed && discovered.sheet)
  const existing = managed ?? (canReuseUnmanaged ? discovered : undefined)

  const link = existing ?? document.createElement('link')
  const hrefChanged = Boolean(existing) && !matchesStyleHref(link, walineStyleUrl, resolvedUrl)

  if (!existing) {
    link.rel = 'stylesheet'
    link.href = walineStyleUrl
  }
  else if (hrefChanged) {
    link.href = walineStyleUrl
    delete link.dataset.valaxySettled
  }

  link.setAttribute(WALINE_STYLE_ATTR, '')
  applyCspNonce(link)

  if (!hrefChanged && (link.sheet || link.dataset.valaxySettled === 'true')) {
    link.dataset.valaxySettled = 'true'
    // Insert or move before theme/site stylesheets so :root overrides keep precedence,
    // including when SSG preload links already emitted this stylesheet after theme CSS.
    positionBeforeSiteStyles(link)
    return Promise.resolve()
  }

  return new Promise<void>((resolve) => {
    let settled = false
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined

    const done = () => {
      if (settled)
        return
      settled = true
      if (fallbackTimer !== undefined)
        clearTimeout(fallbackTimer)
      link.removeEventListener('load', done)
      link.removeEventListener('error', done)
      link.dataset.valaxySettled = 'true'
      resolve()
    }

    // Attach listeners before inserting into DOM so cached/immediate outcomes are never missed.
    link.addEventListener('load', done, { once: true })
    link.addEventListener('error', done, { once: true })
    fallbackTimer = setTimeout(done, STYLE_LOAD_TIMEOUT_MS)

    positionBeforeSiteStyles(link)
    if (!managed && !canReuseUnmanaged && discovered && discovered !== link)
      discovered.remove()
  })
}

const appStore = useAppStore()

const route = useRoute()
const { locale } = useI18n()
const routeVisitPath = computed(() => route.path.replace(/\/$/, '') || '/')
const path = computed(() => props.options.path || routeVisitPath.value)
type WalineEmoji = Exclude<WalineInitOptions['emoji'], boolean | undefined>

const emoji = computed<WalineEmoji>(() => getEmojis(
  props.options.cdn,
  props.options.types,
  props.options.emoji,
) as WalineEmoji)
const walineRef = useTemplateRef<HTMLElement>('waline')
let walineInstance: ReturnType<typeof init> | undefined
let abortPageview: (() => void) | undefined
let abortComment: (() => void) | undefined
let counterSyncController: AbortController | undefined
let cleanupVisitClaim: (() => void) | undefined
let activeVisitKey = ''
let mountedReady = false
let resyncVersion = 0
let unmounted = false

function releaseVisitClaim() {
  cleanupVisitClaim?.()
  cleanupVisitClaim = undefined
  activeVisitKey = ''
}

const ownerApp = typeof window !== 'undefined'
  ? bindWalineAppVisitScope(getCurrentInstance()?.appContext.app, route)
  : undefined

function ensureVisitClaimRetained(
  serverURL: string,
  currentPath: string,
  currentVisitPath: string,
  visitKey: string,
): boolean {
  if (activeVisitKey === visitKey && cleanupVisitClaim)
    return true
  const retained = retainWalinePageviewVisit(serverURL, currentPath, currentVisitPath, ownerApp)
  if (!retained)
    return false
  const prevClaim = cleanupVisitClaim
  cleanupVisitClaim = retained
  activeVisitKey = visitKey
  prevClaim?.()
  return true
}

function retainCurrentVisitClaim() {
  if (typeof window === 'undefined' || unmounted)
    return
  const { pageview, serverURL } = props.options
  const normalizedServerURL = serverURL ? normalizeWalineServerURL(serverURL) : ''
  if (!normalizedServerURL || !pageview)
    return
  const currentPath = path.value
  const currentVisitPath = routeVisitPath.value
  const visitKey = `${normalizedServerURL}|${currentVisitPath}|${currentPath}`
  ensureVisitClaimRetained(normalizedServerURL, currentPath, currentVisitPath, visitKey)
}

retainCurrentVisitClaim()

function detachVisitClaimSelector(serverURL: string, currentPath: string, currentVisitPath: string) {
  if (!cleanupVisitClaim)
    return
  const prevClaim = cleanupVisitClaim
  cleanupVisitClaim = undefined
  try {
    // Detach stale fallback selectors synchronously on option changes while retaining visit ownership.
    cleanupVisitClaim = retainWalinePageviewVisit(serverURL, currentPath, currentVisitPath, ownerApp)
    if (!cleanupVisitClaim)
      activeVisitKey = ''
  }
  finally {
    prevClaim()
  }
}

function stopCounterSync() {
  resyncVersion += 1
  counterSyncController?.abort()
  counterSyncController = undefined
  abortPageview?.()
  abortPageview = undefined
  abortComment?.()
  abortComment = undefined
}

function syncCounters() {
  stopCounterSync()
  if (unmounted)
    return

  const { pageview, comment, serverURL } = props.options
  const normalizedServerURL = serverURL ? normalizeWalineServerURL(serverURL) : ''
  if (!normalizedServerURL || (!pageview && !comment))
    return

  const controller = new AbortController()
  counterSyncController = controller
  const { signal } = controller
  const currentPath = path.value
  const currentVisitPath = routeVisitPath.value
  const visitKey = `${normalizedServerURL}|${currentVisitPath}|${currentPath}`
  const pageviewSelector = typeof pageview === 'string' ? pageview : undefined
  const commentSelector = typeof comment === 'string' ? comment : undefined

  if (pageview) {
    // Retain visit ownership immediately so an unmounting sibling header cannot tear down the shared visit claim.
    ensureVisitClaimRetained(normalizedServerURL, currentPath, currentVisitPath, visitKey)
    // Paint any primary/secondary counts already cached by header sync without waiting for stalled sibling requests.
    reconcileWalinePageviewCounters(normalizedServerURL, currentPath, pageviewSelector, currentVisitPath)
    void waitForActiveWalinePageviewSync(normalizedServerURL, currentPath, pageviewSelector, signal, currentVisitPath).then((outcome) => {
      if (unmounted || signal.aborted || path.value !== currentPath || routeVisitPath.value !== currentVisitPath)
        return
      if (outcome === 'none') {
        const prevClaim = cleanupVisitClaim
        cleanupVisitClaim = undefined
        activeVisitKey = visitKey
        try {
          cleanupVisitClaim = syncWalineMetaCounts(
            { ...props.options, serverURL: normalizedServerURL, lang: props.options.lang || locale.value, comment: false },
            currentPath,
            currentVisitPath,
            ownerApp,
          )
        }
        finally {
          prevClaim?.()
        }
        void waitForActiveWalinePageviewSync(normalizedServerURL, currentPath, pageviewSelector, signal, currentVisitPath).then((ownOutcome) => {
          if (unmounted || signal.aborted || path.value !== currentPath || routeVisitPath.value !== currentVisitPath)
            return
          if (ownOutcome === 'aborted' || ownOutcome === 'none')
            return
          const allCovered = reconcileWalinePageviewCounters(normalizedServerURL, currentPath, pageviewSelector, currentVisitPath, ownOutcome === 'failed')
          if ((ownOutcome === 'ok' || ownOutcome === 'partial' || ownOutcome === 'failed') && allCovered)
            return
          abortPageview = pageviewCount({
            serverURL: normalizedServerURL,
            path: currentPath,
            selector: pageviewSelector,
            update: false,
          })
        })
        return
      }
      ensureVisitClaimRetained(normalizedServerURL, currentPath, currentVisitPath, visitKey)
      const allCovered = reconcileWalinePageviewCounters(normalizedServerURL, currentPath, pageviewSelector, currentVisitPath, outcome === 'failed')
      if ((outcome === 'ok' || outcome === 'partial' || outcome === 'failed') && allCovered)
        return
      abortPageview = pageviewCount({
        serverURL: normalizedServerURL,
        path: currentPath,
        selector: pageviewSelector,
        update: false,
      })
    })
  }

  if (comment) {
    reconcileWalineCommentCounters(normalizedServerURL, currentPath, commentSelector, currentVisitPath)
    void waitForActiveWalineCommentSync(normalizedServerURL, currentPath, commentSelector, signal, currentVisitPath).then((outcome) => {
      if (unmounted || signal.aborted || path.value !== currentPath || routeVisitPath.value !== currentVisitPath)
        return
      const allCovered = outcome !== 'none'
        && reconcileWalineCommentCounters(normalizedServerURL, currentPath, commentSelector, currentVisitPath)
      if (outcome === 'ok' && allCovered)
        return
      abortComment = commentCount({
        serverURL: normalizedServerURL,
        path: currentPath,
        selector: commentSelector,
      })
    })
  }
}

function getWalineOptions() {
  const {
    cdn: _cdn,
    types: _types,
    comment: _comment,
    pageview: _pageview,
    serverURL,
    ...options
  } = props.options
  return {
    ...options,
    serverURL: serverURL ? normalizeWalineServerURL(serverURL) : serverURL,
    path: path.value,
    lang: locale.value,
    dark: appStore.isDark,
    emoji: emoji.value,
  }
}

onMounted(async () => {
  retainCurrentVisitClaim()
  const styleReady = ensureWalineStyle()
  // Allow sibling header metadata components mounting in the same flush to claim counter sync first.
  await nextTick()
  if (unmounted)
    return

  mountedReady = true
  syncCounters()

  await styleReady
  if (unmounted || !walineRef.value)
    return

  walineInstance = init({
    ...getWalineOptions(),
    el: walineRef.value,
  })
})

watch(
  [() => props.options.serverURL, () => props.options.pageview, () => props.options.comment, routeVisitPath, path],
  () => {
    if (unmounted)
      return
    const serverURL = props.options.serverURL
    const normalizedServerURL = serverURL ? normalizeWalineServerURL(serverURL) : ''
    const currentPath = path.value
    const currentVisitPath = routeVisitPath.value
    const nextVisitKey = normalizedServerURL
      ? `${normalizedServerURL}|${currentVisitPath}|${currentPath}`
      : ''
    if (!nextVisitKey || (activeVisitKey && activeVisitKey !== nextVisitKey))
      releaseVisitClaim()
    else if (cleanupVisitClaim && activeVisitKey === nextVisitKey && normalizedServerURL)
      detachVisitClaimSelector(normalizedServerURL, currentPath, currentVisitPath)

    if (nextVisitKey && props.options.pageview && !cleanupVisitClaim)
      retainCurrentVisitClaim()

    if (!mountedReady)
      return

    // Detach prior selector/waiter synchronously before sibling post-flush metadata runs, then resync after DOM/claims settle.
    stopCounterSync()
    const version = resyncVersion
    void nextTick().then(() => {
      if (!unmounted && mountedReady && version === resyncVersion)
        syncCounters()
    })
  },
  { flush: 'pre' },
)

watch(
  [() => props.options, path, locale, () => appStore.isDark, emoji],
  () => walineInstance?.update(getWalineOptions()),
  { deep: true },
)

onUnmounted(() => {
  unmounted = true
  mountedReady = false
  releaseVisitClaim()
  stopCounterSync()
  walineInstance?.destroy()
})
</script>

<template>
  <div ref="waline" />
</template>

<style>
:root {
  --waline-theme-color: var(--va-c-primary);
  --waline-active-color: var(--va-c-primary-light);
}
</style>
