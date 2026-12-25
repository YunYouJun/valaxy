<script setup lang="ts">
import type { Component, DirectiveBinding, PropType, Slot, SlotsType, VNode, VNodeArrayChildren } from 'vue'
import { Comment, computed, defineComponent, Fragment, h, inject, markRaw, nextTick, onBeforeUnmount, onErrorCaptured, onMounted, onUpdated, shallowRef, Text, vShow, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  canonicalizeSameOriginStylesheetUrl,
  canonicalizeStylesheetUrl,
  extractSameOriginStylesheetUrl,
  extractStylesheetUrl,
  getEffectiveIntegrityPolicyKey,
  isAnyOriginStylesheetLoaded,
  isStylesheetLoaded,
  isStylesheetRel,
  subscribeDocumentImportMapPolicyChanges,
  VALAXY_LAZY_INTEGRITY_MAP_KEY,
} from '../utils/lazy-css-check'

export type LazyComponentLoader = () => Promise<Component | { default: Component }>

defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  /** Async import factory for the target component. */
  loader: LazyComponentLoader
  /** Explicit entry module URL override when known ahead of time. */
  entryUrl?: string
  /** Base module URL (`import.meta.url` of the generated wrapper) used to resolve relative dynamic imports. */
  loaderBaseUrl?: string
  /** Authoritative integrity metadata map (`canonicalUrl -> sri`) injected or passed to verify recovered modules. */
  integrityMap?: ReadonlyMap<string, string> | Record<string, string>
  /** Attributes and props forwarded to the resolved component. */
  componentProps?: Record<string, unknown>
  /** Target component name for diagnostics and DOM state inspection. */
  componentName?: string
  /** Optional same-origin stylesheets required before marking the component loaded. */
  stylesheets?: string[]
  /** Reserved minimum height before the component mounts to avoid layout shift. */
  minHeight?: string
  /** IntersectionObserver rootMargin for preloading slightly ahead of the viewport. */
  rootMargin?: string
  /** Immediately load on mount without waiting for viewport intersection. */
  eager?: boolean
  /** Optional title displayed inside the lightweight placeholder. */
  label?: string
  /** Keep inline/textual slot content visible before activation. */
  inline?: boolean
}>(), {
  rootMargin: '600px 0px',
  eager: false,
  inline: false,
})

const injectedIntegrityMap = inject(VALAXY_LAZY_INTEGRITY_MAP_KEY, undefined)
const effectiveIntegrityMap = computed(() => props.integrityMap ?? injectedIntegrityMap)

let retryUtilsPromise: Promise<typeof import('../utils/lazy-module-retry')> | undefined

function loadRetryUtils() {
  if (!retryUtilsPromise) {
    retryUtilsPromise = import('../utils/lazy-module-retry').catch((err) => {
      retryUtilsPromise = undefined
      throw err
    })
  }
  return retryUtilsPromise
}

function getFallbackErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? '')
}

function isFallbackCssError(error: unknown): boolean {
  return /^Unable to preload CSS for\s+\S+\.css(?:[?#]\S*)?\.?$/i.test(getFallbackErrorMessage(error).trim())
}

const { t } = useI18n()
const resolvedCache = getGlobalStore(
  '__valaxyLazyComponentCache__',
  () => new WeakMap<LazyComponentLoader, Map<string, Component>>(),
)

const domIntegrityPolicyVersion = shallowRef(0)
const unsubscribeDomIntegrity = typeof document !== 'undefined'
  ? subscribeDocumentImportMapPolicyChanges(document, () => {
      domIntegrityPolicyVersion.value += 1
    })
  : undefined

function getCurrentIntegrityScopeKey(): string {
  void domIntegrityPolicyVersion.value
  return getEffectiveIntegrityPolicyKey(effectiveIntegrityMap.value)
}

function getResolvedCacheKey(ctx: LoadContext): string {
  return `${ctx.entryUrl ?? ''}\0${ctx.integrityScopeKey}`
}

function getCachedComponent(ctx: LoadContext): Component | undefined {
  return resolvedCache.get(ctx.loader)?.get(getResolvedCacheKey(ctx))
}

function setCachedComponent(ctx: LoadContext, comp: Component) {
  let byEntry = resolvedCache.get(ctx.loader)
  if (!byEntry) {
    byEntry = new Map<string, Component>()
    resolvedCache.set(ctx.loader, byEntry)
  }
  byEntry.set(getResolvedCacheKey(ctx), comp)
}
const loaderStylesheetsMap = getGlobalStore('__valaxyLazyLoaderStylesheets__', () => new WeakMap<LazyComponentLoader, Map<string, Set<string>>>())
const componentStylesheetsMap = getGlobalStore('__valaxyLazyComponentStylesheets__', () => new Map<string, Set<string>>())
const loaderExternalStylesheetsMap = getGlobalStore('__valaxyLazyLoaderExternalStylesheets__', () => new WeakMap<LazyComponentLoader, Map<string, Set<string>>>())
const componentExternalStylesheetsMap = getGlobalStore('__valaxyLazyComponentExternalStylesheets__', () => new Map<string, Set<string>>())
const seenExternalLinkUrls = getGlobalStore('__valaxyLazySeenExternalLinkUrls__', () => new Set<string>())
const failedStylesheetsMap = getGlobalStore('__valaxyLazyFailedStylesheets__', () => new Map<string, number>())

const hostRef = shallowRef<HTMLElement>()
const inlineTriggerRef = shallowRef<HTMLElement>()
const hasNestedInteractiveDom = shallowRef(false)
const hasInteractiveAncestor = shallowRef(false)
const domInlineInteractiveOverride = shallowRef<boolean | null>(null)
const status = shallowRef<'idle' | 'loading' | 'loaded' | 'error'>('idle')
const resolved = shallowRef<Component | null>(null)
const retryCount = shallowRef(0)

const FOCUSABLE_SELECTOR = [
  'button:not(:disabled)',
  'a[href]',
  'input:not(:disabled):not([type="hidden"])',
  'textarea:not(:disabled)',
  'select:not(:disabled)',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

const INTERACTIVE_DOM_CANDIDATE_SELECTOR = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  'iframe',
  'audio[controls]',
  'video[controls]',
  '[tabindex]',
].join(', ')

function isHtmlBooleanProp(val: unknown): boolean {
  return val !== undefined && val !== null && val !== false
}

interface CssDeclState {
  value: string
  important: boolean
}

function applyCssDecl(
  target: { display?: CssDeclState, visibility?: CssDeclState },
  prop: string,
  rawValue: string,
): void {
  const lowerProp = prop.trim().toLowerCase()
  if (lowerProp !== 'display' && lowerProp !== 'visibility')
    return
  let trimmed = rawValue.trim().toLowerCase()
  const importantMatch = /\s*!\s*important\s*$/i.exec(trimmed)
  const important = Boolean(importantMatch)
  if (importantMatch)
    trimmed = trimmed.slice(0, importantMatch.index).trim()
  const prev = target[lowerProp]
  if (!prev || important || !prev.important)
    target[lowerProp] = { value: trimmed, important }
}

function parseCssStyleString(
  cssText: string,
  target: { display?: CssDeclState, visibility?: CssDeclState },
): void {
  let propBuf = ''
  let valBuf = ''
  let seenColon = false
  let parenDepth = 0
  let bracketDepth = 0
  let braceDepth = 0
  let i = 0

  while (i < cssText.length) {
    const ch = cssText[i]
    if (ch === '/' && cssText[i + 1] === '*') {
      const closeIdx = cssText.indexOf('*/', i + 2)
      i = closeIdx === -1 ? cssText.length : closeIdx + 2
      continue
    }
    if (ch === '\'' || ch === '"') {
      const quote = ch
      let token = ch
      i += 1
      while (i < cssText.length) {
        const inner = cssText[i]
        token += inner
        if (inner === '\\' && i + 1 < cssText.length) {
          i += 1
          token += cssText[i]
          i += 1
          continue
        }
        i += 1
        if (inner === quote)
          break
      }
      if (seenColon)
        valBuf += token
      else
        propBuf += token
      continue
    }

    if (ch === '(') {
      parenDepth += 1
    }
    else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1
    }
    else if (ch === '[') {
      bracketDepth += 1
    }
    else if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1
    }
    else if (ch === '{') {
      braceDepth += 1
    }
    else if (ch === '}' && braceDepth > 0) {
      braceDepth -= 1
    }
    else if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      if (ch === ':' && !seenColon) {
        seenColon = true
        i += 1
        continue
      }
      if (ch === ';') {
        if (seenColon)
          applyCssDecl(target, propBuf, valBuf)
        propBuf = ''
        valBuf = ''
        seenColon = false
        i += 1
        continue
      }
    }

    if (seenColon)
      valBuf += ch
    else
      propBuf += ch
    i += 1
  }

  if (seenColon)
    applyCssDecl(target, propBuf, valBuf)
}

function collectStyleDeclState(
  style: unknown,
  target: { display?: CssDeclState, visibility?: CssDeclState },
): void {
  if (!style)
    return
  if (typeof style === 'string') {
    parseCssStyleString(style, target)
    return
  }
  if (Array.isArray(style)) {
    for (const item of style)
      collectStyleDeclState(item, target)
    return
  }
  if (typeof style === 'object') {
    for (const [prop, val] of Object.entries(style as Record<string, unknown>)) {
      if (typeof val === 'string')
        applyCssDecl(target, prop, val)
    }
  }
}

function parseTabIndex(val: unknown): number | null {
  if (val === undefined || val === null || typeof val === 'boolean')
    return null
  const raw = String(val).trim()
  if (!/^-?\d+$/.test(raw))
    return null
  return Number.parseInt(raw, 10)
}

function isFocusableTabIndex(val: unknown): boolean {
  const parsed = parseTabIndex(val)
  return parsed !== null && parsed >= 0
}

function isNegativeTabIndex(val: unknown): boolean {
  const parsed = parseTabIndex(val)
  return parsed !== null && parsed < 0
}

function isElementVisibleForFocus(node: Element, root: HTMLElement): boolean {
  let cur: Element | null = node
  while (cur) {
    if (cur.hasAttribute('hidden') || cur.hasAttribute('inert'))
      return false
    if (cur instanceof HTMLElement && cur.style.display === 'none')
      return false
    if (typeof getComputedStyle === 'function' && getComputedStyle(cur).display === 'none')
      return false
    if (cur === root)
      break
    cur = cur.parentElement
  }
  if (typeof getComputedStyle === 'function' && node.isConnected) {
    const vis = getComputedStyle(node).visibility
    if (vis === 'hidden' || vis === 'collapse')
      return false
    if (vis === 'visible')
      return true
  }
  cur = node
  while (cur) {
    if (cur instanceof HTMLElement) {
      const vis = cur.style.visibility
      if (vis === 'visible')
        return true
      if (vis === 'hidden' || vis === 'collapse')
        return false
    }
    if (cur === root)
      break
    cur = cur.parentElement
  }
  return true
}

function isControlDisabledDom(node: Element): boolean {
  if ((node as HTMLButtonElement).disabled || node.hasAttribute('disabled'))
    return true
  try {
    if (node.closest('fieldset:disabled'))
      return true
  }
  catch {}
  let parent = node.parentElement
  while (parent) {
    if (parent.tagName.toLowerCase() === 'fieldset' && ((parent as HTMLFieldSetElement).disabled || parent.hasAttribute('disabled')))
      return true
    parent = parent.parentElement
  }
  return false
}

function hasInteractiveDomDescendant(el: HTMLElement): boolean {
  for (const node of el.querySelectorAll(INTERACTIVE_DOM_CANDIDATE_SELECTOR)) {
    if (!isElementVisibleForFocus(node, el))
      continue
    const tag = node.tagName.toLowerCase()
    if (tag === 'input' && (node.getAttribute('type') ?? '').trim().toLowerCase() === 'hidden')
      continue
    if (isNegativeTabIndex(node.getAttribute('tabindex')))
      continue
    if (tag === 'button' || tag === 'input' || tag === 'select' || tag === 'textarea') {
      if (isControlDisabledDom(node))
        continue
      return true
    }
    if (tag === 'a' || tag === 'summary' || tag === 'iframe' || tag === 'audio' || tag === 'video')
      return true
    if (isFocusableTabIndex(node.getAttribute('tabindex')))
      return true
  }
  return false
}

let observer: IntersectionObserver | undefined
let observedHostEl: HTMLElement | undefined
let observedRootMargin: string | undefined
let inlineDomObserver: MutationObserver | undefined
let unsubscribeDocStyles: (() => void) | undefined
let observedInlineTriggerEl: HTMLElement | undefined
let observedAncestors: HTMLElement[] = []
let disposed = false
let loadGeneration = 0
let hadModuleFailure = false
let hasUnknownExternalStylesheetFailure = false
let fatalModuleRetryError: unknown = null
const failedDepUrls = new Set<string>()

interface LoadContext {
  generation: number
  loader: LazyComponentLoader
  entryUrl: string | undefined
  loaderBaseUrl: string | undefined
  componentName: string | undefined
  stylesheets: string[] | undefined
  integrityScopeKey: string
}

function createLoadContext(): LoadContext {
  loadGeneration += 1
  return {
    generation: loadGeneration,
    loader: props.loader,
    entryUrl: props.entryUrl,
    loaderBaseUrl: props.loaderBaseUrl,
    componentName: props.componentName,
    stylesheets: props.stylesheets ? [...props.stylesheets] : undefined,
    integrityScopeKey: getCurrentIntegrityScopeKey(),
  }
}

function isStaleLoad(ctx: LoadContext): boolean {
  return disposed
    || ctx.generation !== loadGeneration
    || props.loader !== ctx.loader
    || props.entryUrl !== ctx.entryUrl
    || getCurrentIntegrityScopeKey() !== ctx.integrityScopeKey
}

function teardownViewportObserver() {
  observer?.disconnect()
  observer = undefined
  observedHostEl = undefined
  observedRootMargin = undefined
}

interface SharedDocStylesWatcher {
  listeners: Set<() => void>
  observer: MutationObserver | undefined
  onLoad: (event: Event) => void
  onResize: () => void
  win: Window | undefined
}

const DOC_STYLES_WATCHERS_KEY = '__valaxyLazyDocStylesWatchers__'

function isStylesheetLinkElement(target: unknown): target is HTMLLinkElement {
  if (typeof HTMLLinkElement === 'undefined' || !(target instanceof HTMLLinkElement))
    return false
  return isStylesheetRel(target.getAttribute?.('rel') ?? target.rel)
}

function isStyleOrLinkNode(node: Node | null | undefined): boolean {
  if (!node || typeof Element === 'undefined' || !(node instanceof Element))
    return false
  const tag = node.tagName.toLowerCase()
  return tag === 'style' || tag === 'link'
}

function hasStyleOrLinkSubtree(nodes: NodeList): boolean {
  for (const node of Array.from(nodes)) {
    if (isStyleOrLinkNode(node))
      return true
    if (typeof Element !== 'undefined' && node instanceof Element && node.querySelector('style, link'))
      return true
  }
  return false
}

function subscribeDocumentStyleChanges(doc: Document, listener: () => void): () => void {
  const watchers = getGlobalStore(
    DOC_STYLES_WATCHERS_KEY,
    () => new WeakMap<Document, SharedDocStylesWatcher>(),
  )
  let entry = watchers.get(doc)
  if (!entry) {
    const listeners = new Set<() => void>()
    const notify = () => {
      for (const cb of [...listeners])
        cb()
    }
    const onLoad = (event: Event) => {
      if (isStylesheetLinkElement(event.target))
        notify()
    }
    const onResize = () => {
      notify()
    }
    const rootStyleContainer = doc.documentElement ?? doc.head ?? doc.body
    let docObserver: MutationObserver | undefined
    if (rootStyleContainer && typeof MutationObserver !== 'undefined') {
      docObserver = new MutationObserver((records) => {
        for (const record of records) {
          if (
            isStyleOrLinkNode(record.target)
            || isStyleOrLinkNode(record.target.parentNode)
            || hasStyleOrLinkSubtree(record.addedNodes)
            || hasStyleOrLinkSubtree(record.removedNodes)
          ) {
            notify()
            break
          }
        }
      })
      docObserver.observe(rootStyleContainer, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['disabled', 'media', 'href', 'rel'],
      })
    }
    doc.addEventListener('load', onLoad, true)
    const win = doc.defaultView ?? (typeof window !== 'undefined' ? window : undefined)
    win?.addEventListener('resize', onResize, { passive: true })
    entry = {
      listeners,
      observer: docObserver,
      onLoad,
      onResize,
      win: win ?? undefined,
    }
    watchers.set(doc, entry)
  }

  entry.listeners.add(listener)
  let unsubscribed = false
  return () => {
    if (unsubscribed)
      return
    unsubscribed = true
    const current = watchers.get(doc)
    if (!current)
      return
    current.listeners.delete(listener)
    if (current.listeners.size === 0) {
      current.observer?.disconnect()
      doc.removeEventListener('load', current.onLoad, true)
      current.win?.removeEventListener('resize', current.onResize)
      watchers.delete(doc)
    }
  }
}

function teardownInlineDomObserver() {
  inlineDomObserver?.disconnect()
  inlineDomObserver = undefined
  unsubscribeDocStyles?.()
  unsubscribeDocStyles = undefined
  observedInlineTriggerEl = undefined
  observedAncestors = []
}

function syncInlineDomState() {
  const el = inlineTriggerRef.value
  if (!props.inline || status.value === 'loaded' || !el) {
    if (hasNestedInteractiveDom.value)
      hasNestedInteractiveDom.value = false
    if (hasInteractiveAncestor.value)
      hasInteractiveAncestor.value = false
    if (domInlineInteractiveOverride.value !== null)
      domInlineInteractiveOverride.value = null
    teardownInlineDomObserver()
    return
  }
  const nextNested = hasInteractiveDomDescendant(el)
  if (hasNestedInteractiveDom.value !== nextNested)
    hasNestedInteractiveDom.value = nextNested
  const nextAncestor = Boolean(el.parentElement?.closest('a[href], button, summary, [role="button"], [role="link"]'))
  if (hasInteractiveAncestor.value !== nextAncestor)
    hasInteractiveAncestor.value = nextAncestor
  const domInteractive = !nextNested && !nextAncestor
  const currentlyInteractive = el.getAttribute('role') === 'button'
  if (domInteractive !== currentlyInteractive || (domInlineInteractiveOverride.value !== null && domInlineInteractiveOverride.value !== domInteractive))
    domInlineInteractiveOverride.value = domInteractive
}

function setupInlineDomObserver() {
  const el = inlineTriggerRef.value
  if (!props.inline || status.value === 'loaded' || !el || typeof MutationObserver === 'undefined') {
    teardownInlineDomObserver()
    return
  }
  const ancestors: HTMLElement[] = []
  for (let parent = el.parentElement; parent; parent = parent.parentElement)
    ancestors.push(parent)

  const sameTargets = observedInlineTriggerEl === el
    && observedAncestors.length === ancestors.length
    && ancestors.every((node, index) => observedAncestors[index] === node)
  if (sameTargets)
    return

  teardownInlineDomObserver()
  observedInlineTriggerEl = el
  observedAncestors = ancestors
  inlineDomObserver = new MutationObserver(() => syncInlineDomState())
  inlineDomObserver.observe(el, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['href', 'type', 'controls', 'disabled', 'hidden', 'inert', 'style', 'class', 'tabindex', 'role'],
  })
  for (const ancestor of ancestors) {
    inlineDomObserver.observe(ancestor, {
      attributes: true,
      attributeFilter: ['href', 'role', 'class', 'style', 'hidden', 'inert'],
    })
  }
  if (typeof document !== 'undefined')
    unsubscribeDocStyles = subscribeDocumentStyleChanges(document, syncInlineDomState)
}

function isVNodeHiddenByDirective(node: VNode): boolean {
  const dirs = (node as VNode & { dirs?: DirectiveBinding[] | null }).dirs
  if (!Array.isArray(dirs) || dirs.length === 0)
    return false
  for (const binding of dirs) {
    if (binding && binding.dir === vShow && !binding.value)
      return true
  }
  return false
}

function getForwardedSlotNames(currentSlots: Record<string, unknown>): string[] {
  return Object.keys(currentSlots).filter(name => name !== 'placeholder')
}

function getVNodeChildren(node: VNode): VNode[] {
  const { children } = node
  if (Array.isArray(children))
    return children.filter((item): item is VNode => Boolean(item && typeof item === 'object' && 'type' in item))
  return []
}

const IGNORED_FALLBACK_TEXT_TAGS = new Set(['script', 'style', 'template', 'noscript'])

function resolveVNodeVisibility(
  style: unknown,
  inheritedVisibilityHidden: boolean,
): { subtreeHidden: boolean, selfVisibilityHidden: boolean } {
  if (!style)
    return { subtreeHidden: false, selfVisibilityHidden: inheritedVisibilityHidden }
  const state: { display?: CssDeclState, visibility?: CssDeclState } = {}
  collectStyleDeclState(style, state)
  if (state.display?.value === 'none')
    return { subtreeHidden: true, selfVisibilityHidden: true }
  if (state.visibility?.value === 'visible')
    return { subtreeHidden: false, selfVisibilityHidden: false }
  if (state.visibility?.value === 'hidden' || state.visibility?.value === 'collapse')
    return { subtreeHidden: false, selfVisibilityHidden: true }
  return { subtreeHidden: false, selfVisibilityHidden: inheritedVisibilityHidden }
}

function collectStaticFallbackText(nodes: VNodeArrayChildren | undefined, out: string[], inheritedVisibilityHidden = false): void {
  if (!Array.isArray(nodes))
    return
  for (const raw of nodes) {
    if (typeof raw === 'string') {
      if (!inheritedVisibilityHidden) {
        const trimmed = raw.trim()
        if (trimmed.length > 0)
          out.push(trimmed)
      }
      continue
    }
    if (typeof raw === 'number') {
      if (!inheritedVisibilityHidden)
        out.push(String(raw))
      continue
    }
    if (Array.isArray(raw)) {
      collectStaticFallbackText(raw, out, inheritedVisibilityHidden)
      continue
    }
    if (!raw || typeof raw !== 'object' || !('type' in raw))
      continue
    if (raw.type === Comment)
      continue
    if (raw.type === Text) {
      if (!inheritedVisibilityHidden) {
        const trimmed = String(raw.children ?? '').trim()
        if (trimmed.length > 0)
          out.push(trimmed)
      }
      continue
    }
    if (raw.type === Fragment) {
      collectStaticFallbackText(raw.children as VNodeArrayChildren, out, inheritedVisibilityHidden)
      continue
    }
    if (typeof raw.type === 'string') {
      if (IGNORED_FALLBACK_TEXT_TAGS.has(raw.type.toLowerCase()))
        continue
      const rawProps = raw.props as Record<string, unknown> | null | undefined
      if ((rawProps && isHtmlBooleanProp(rawProps.hidden)) || isVNodeHiddenByDirective(raw))
        continue
      const vis = resolveVNodeVisibility(rawProps?.style, inheritedVisibilityHidden)
      if (vis.subtreeHidden)
        continue
      if (typeof raw.children === 'string') {
        if (!vis.selfVisibilityHidden) {
          const trimmed = raw.children.trim()
          if (trimmed.length > 0)
            out.push(trimmed)
        }
      }
      else if (Array.isArray(raw.children)) {
        collectStaticFallbackText(raw.children, out, vis.selfVisibilityHidden)
      }
    }
  }
}

interface ColdFallbackState {
  ssrInlineInteractive: boolean
  inlineText: string
  printFallbackText: string
  placeholderNodes?: VNodeArrayChildren
}

const EMPTY_COLD_STATE: ColdFallbackState = {
  ssrInlineInteractive: true,
  inlineText: '',
  printFallbackText: '',
  placeholderNodes: undefined,
}

function isInlineTriggerInteractive(ssrInteractive: boolean): boolean {
  if (domInlineInteractiveOverride.value !== null)
    return domInlineInteractiveOverride.value
  return !hasInteractiveAncestor.value && !hasNestedInteractiveDom.value && ssrInteractive
}

function evaluateSlotNodes(slotFn: Slot | undefined, slotArgs: Record<string, unknown> = {}): VNodeArrayChildren | undefined {
  if (typeof slotFn !== 'function')
    return undefined
  try {
    return slotFn(slotArgs)
  }
  catch {
    return undefined
  }
}

function hasInteractiveSlotVNodes(nodes: VNodeArrayChildren | undefined, inDisabledFieldset = false, inheritedVisibilityHidden = false): boolean {
  if (!Array.isArray(nodes))
    return false
  for (const raw of nodes) {
    if (Array.isArray(raw)) {
      if (hasInteractiveSlotVNodes(raw, inDisabledFieldset, inheritedVisibilityHidden))
        return true
      continue
    }
    if (!raw || typeof raw !== 'object' || !('type' in raw))
      continue
    const rawProps = raw.props as Record<string, unknown> | null | undefined
    if ((rawProps && (isHtmlBooleanProp(rawProps.hidden) || isHtmlBooleanProp(rawProps.inert))) || isVNodeHiddenByDirective(raw))
      continue
    const vis = resolveVNodeVisibility(rawProps?.style, inheritedVisibilityHidden)
    if (vis.subtreeHidden)
      continue
    const tag = typeof raw.type === 'string' ? raw.type.toLowerCase() : ''
    const nextDisabledFieldset = inDisabledFieldset || (tag === 'fieldset' && isHtmlBooleanProp(rawProps?.disabled))
    const rawTabIndex = rawProps?.tabindex ?? rawProps?.tabIndex
    const hasNegTabIndex = isNegativeTabIndex(rawTabIndex)
    const isDisabledControl = (tag === 'button' || tag === 'input' || tag === 'select' || tag === 'textarea')
      && (isHtmlBooleanProp(rawProps?.disabled) || nextDisabledFieldset)
    const isHiddenInput = tag === 'input' && String(rawProps?.type ?? '').trim().toLowerCase() === 'hidden'
    if (!vis.selfVisibilityHidden) {
      if (tag && !hasNegTabIndex) {
        if (tag === 'a' && rawProps?.href !== undefined && rawProps.href !== null && rawProps.href !== false)
          return true
        if ((tag === 'button' || tag === 'select' || tag === 'textarea') && !isDisabledControl)
          return true
        if (tag === 'input' && !isHiddenInput && !isDisabledControl)
          return true
        if ((tag === 'audio' || tag === 'video') && isHtmlBooleanProp(rawProps?.controls))
          return true
        if (tag === 'summary' || tag === 'iframe')
          return true
      }
      if (rawProps && !isDisabledControl && !isHiddenInput && isFocusableTabIndex(rawTabIndex))
        return true
    }
    if (raw.type === Fragment) {
      if (hasInteractiveSlotVNodes(raw.children as VNodeArrayChildren, nextDisabledFieldset, vis.selfVisibilityHidden))
        return true
      continue
    }
    if (hasInteractiveSlotVNodes(getVNodeChildren(raw), nextDisabledFieldset, vis.selfVisibilityHidden))
      return true
  }
  return false
}

function computeColdFallbackState(
  currentSlots: Record<string, Slot | undefined>,
  isInline: boolean,
  placeholderArgs: Record<string, unknown>,
): ColdFallbackState {
  if (isInline && currentSlots.placeholder) {
    const placeholderNodes = evaluateSlotNodes(currentSlots.placeholder, placeholderArgs)
    const out: string[] = []
    collectStaticFallbackText(placeholderNodes, out)
    return {
      ssrInlineInteractive: !hasInteractiveSlotVNodes(placeholderNodes),
      inlineText: out.join(' ').trim(),
      printFallbackText: '',
      placeholderNodes,
    }
  }

  if (!isInline && currentSlots.placeholder) {
    return {
      ssrInlineInteractive: false,
      inlineText: '',
      printFallbackText: '',
    }
  }

  const defaultNodes = evaluateSlotNodes(currentSlots.default)
  const out: string[] = []
  collectStaticFallbackText(defaultNodes, out)
  const text = out.join(' ').trim()
  if (isInline) {
    return {
      ssrInlineInteractive: true,
      inlineText: text,
      printFallbackText: '',
    }
  }
  return {
    ssrInlineInteractive: false,
    inlineText: '',
    printFallbackText: text,
  }
}

// eslint-disable-next-line vue/one-component-per-file -- internal render helper for ValaxyLazyViewport
const RenderColdScope = defineComponent({
  name: 'ValaxyLazyViewportColdScope',
  props: {
    active: {
      type: Boolean,
      required: true,
    },
    inline: {
      type: Boolean,
      required: true,
    },
    slots: {
      type: Object as PropType<Record<string, Slot | undefined>>,
      required: true,
    },
    placeholderArgs: {
      type: Object as PropType<Record<string, unknown>>,
      required: true,
    },
  },
  slots: Object as SlotsType<{
    default: (cold: ColdFallbackState) => VNode[]
  }>,
  setup(scopeProps, { slots: ownSlots }) {
    return () => {
      const cold = scopeProps.active
        ? computeColdFallbackState(
            scopeProps.slots,
            scopeProps.inline,
            scopeProps.placeholderArgs,
          )
        : EMPTY_COLD_STATE
      return ownSlots.default?.(cold)
    }
  },
})

// eslint-disable-next-line vue/one-component-per-file -- internal render helper for ValaxyLazyViewport
const RenderVNodes = defineComponent({
  name: 'ValaxyLazyViewportVNodes',
  props: {
    nodes: {
      type: Array as PropType<VNodeArrayChildren>,
      default: undefined,
    },
  },
  setup(vnodeProps) {
    return () => {
      const nodes = vnodeProps.nodes
      if (!nodes)
        return null
      const branchKey = (nodes as VNodeArrayChildren & { key?: string | number | symbol }).key
      const firstNodeKey = nodes.length === 1 && nodes[0] && typeof nodes[0] === 'object' && 'key' in nodes[0]
        ? nodes[0].key
        : undefined
      const rawKey = branchKey ?? firstNodeKey
      const fragmentKey = rawKey !== undefined && rawKey !== null && typeof rawKey !== 'symbol'
        ? rawKey
        : '_placeholder'
      return h(Fragment, { key: fragmentKey }, nodes)
    }
  },
})

function getGlobalStore<T extends object>(key: string, create: () => T): T {
  const scope = globalThis as Record<string, unknown>
  if (!scope[key])
    scope[key] = create()
  return scope[key] as T
}

function getEntryKey(ctx: LoadContext): string {
  return ctx.entryUrl ?? ''
}

function getComponentEntryKey(ctx: LoadContext): string | null {
  if (!ctx.componentName || !ctx.entryUrl)
    return null
  return `${ctx.componentName}\0${ctx.entryUrl}`
}

function addTrackedStylesheet(
  ctx: LoadContext,
  loaderMap: WeakMap<LazyComponentLoader, Map<string, Set<string>>>,
  componentMap: Map<string, Set<string>>,
  cssUrl: string,
) {
  let byEntry = loaderMap.get(ctx.loader)
  if (!byEntry) {
    byEntry = new Map<string, Set<string>>()
    loaderMap.set(ctx.loader, byEntry)
  }
  const entryKey = getEntryKey(ctx)
  let urls = byEntry.get(entryKey)
  if (!urls) {
    urls = new Set<string>()
    byEntry.set(entryKey, urls)
  }
  urls.add(cssUrl)

  const compKey = getComponentEntryKey(ctx)
  if (compKey) {
    let byName = componentMap.get(compKey)
    if (!byName) {
      byName = new Set<string>()
      componentMap.set(compKey, byName)
    }
    byName.add(cssUrl)
  }
}

function recordLoaderStylesheet(ctx: LoadContext, cssUrl: string) {
  addTrackedStylesheet(ctx, loaderStylesheetsMap, componentStylesheetsMap, cssUrl)
}

function recordExternalLoaderStylesheet(ctx: LoadContext, cssUrl: string) {
  addTrackedStylesheet(ctx, loaderExternalStylesheetsMap, componentExternalStylesheetsMap, cssUrl)
}

function recordFailedStylesheet(cssUrl: string) {
  failedStylesheetsMap.set(cssUrl, (failedStylesheetsMap.get(cssUrl) ?? 0) + 1)
}

function recordWeakMapCssDeps(
  ctx: LoadContext,
  storeKey: '__valaxyLazyModuleCssDeps__' | '__valaxyLazyErrorCssDeps__',
  target: unknown,
  markFailed = false,
): boolean {
  if (!target || (typeof target !== 'object' && typeof target !== 'function'))
    return false
  const store = (globalThis as Record<string, unknown>)[storeKey]
  if (!(store instanceof WeakMap))
    return false

  let recorded = false
  const seen = new Set<unknown>()
  const inspect = (candidate: unknown) => {
    if (!candidate || (typeof candidate !== 'object' && typeof candidate !== 'function') || seen.has(candidate))
      return
    seen.add(candidate)
    const deps = store.get(candidate) as Iterable<string> | undefined
    if (deps) {
      for (const href of deps) {
        const canonical = canonicalizeSameOriginStylesheetUrl(href)
        if (canonical) {
          recorded = true
          recordLoaderStylesheet(ctx, canonical)
          if (isStylesheetLoaded(canonical))
            failedStylesheetsMap.delete(canonical)
          else if (markFailed && !failedStylesheetsMap.has(canonical))
            recordFailedStylesheet(canonical)
          continue
        }
        const externalCss = canonicalizeStylesheetUrl(href)
        if (externalCss) {
          recorded = true
          recordExternalLoaderStylesheet(ctx, externalCss)
          if (isAnyOriginStylesheetLoaded(externalCss))
            failedStylesheetsMap.delete(externalCss)
          else if (markFailed && !failedStylesheetsMap.has(externalCss))
            recordFailedStylesheet(externalCss)
        }
      }
    }
  }

  inspect(target)
  if (typeof target === 'object' && target !== null && 'default' in target)
    inspect((target as { default?: unknown }).default)
  return recorded
}

function getRequiredStylesheets(ctx: LoadContext): string[] {
  const required = new Set<string>()
  for (const cssUrl of loaderStylesheetsMap.get(ctx.loader)?.get(getEntryKey(ctx)) ?? [])
    required.add(cssUrl)
  const compKey = getComponentEntryKey(ctx)
  if (compKey) {
    for (const cssUrl of componentStylesheetsMap.get(compKey) ?? [])
      required.add(cssUrl)
  }
  for (const href of ctx.stylesheets ?? []) {
    const canonicalUrl = canonicalizeSameOriginStylesheetUrl(href)
    if (canonicalUrl)
      required.add(canonicalUrl)
  }
  return [...required]
}

function getExternalStylesheets(ctx: LoadContext): string[] {
  const external = new Set<string>()
  for (const cssUrl of loaderExternalStylesheetsMap.get(ctx.loader)?.get(getEntryKey(ctx)) ?? [])
    external.add(cssUrl)
  const compKey = getComponentEntryKey(ctx)
  if (compKey) {
    for (const cssUrl of componentExternalStylesheetsMap.get(compKey) ?? [])
      external.add(cssUrl)
  }
  for (const href of ctx.stylesheets ?? []) {
    if (canonicalizeSameOriginStylesheetUrl(href))
      continue
    const canonicalUrl = canonicalizeStylesheetUrl(href)
    if (canonicalUrl)
      external.add(canonicalUrl)
  }
  return [...external]
}

function hasUnloadedMatchingExternalLink(canonicalCssUrl: string): boolean {
  if (typeof document === 'undefined' || isAnyOriginStylesheetLoaded(canonicalCssUrl))
    return false
  for (const link of Array.from(document.getElementsByTagName('link'))) {
    if (!isStylesheetRel(link.getAttribute?.('rel') ?? link.rel) || link.disabled || link.hasAttribute?.('disabled') || link.sheet?.disabled)
      continue
    const href = link.href || link.getAttribute?.('href')
    if (href && canonicalizeStylesheetUrl(href) === canonicalCssUrl)
      return true
  }
  return false
}

function hasPendingRequiredStylesheets(ctx: LoadContext): boolean {
  for (const cssUrl of getRequiredStylesheets(ctx)) {
    if (isStylesheetLoaded(cssUrl)) {
      failedStylesheetsMap.delete(cssUrl)
      continue
    }
    return true
  }
  return false
}

function hasPendingExternalStylesheets(ctx: LoadContext, requireDomPresence = false): boolean {
  if (hasUnknownExternalStylesheetFailure)
    return true
  for (const cssUrl of getExternalStylesheets(ctx)) {
    if (isAnyOriginStylesheetLoaded(cssUrl)) {
      seenExternalLinkUrls.add(cssUrl)
      failedStylesheetsMap.delete(cssUrl)
      continue
    }
    if (requireDomPresence)
      return true
    if (
      failedStylesheetsMap.has(cssUrl)
      || hasUnloadedMatchingExternalLink(cssUrl)
      || seenExternalLinkUrls.has(cssUrl)
      || (ctx.stylesheets?.some(href => canonicalizeStylesheetUrl(href) === cssUrl) ?? false)
    ) {
      return true
    }
  }
  return false
}

function syncExternalStylesheetsAfterLoad(ctx: LoadContext) {
  hasUnknownExternalStylesheetFailure = false
  for (const cssUrl of getExternalStylesheets(ctx)) {
    if (isAnyOriginStylesheetLoaded(cssUrl)) {
      seenExternalLinkUrls.add(cssUrl)
      failedStylesheetsMap.delete(cssUrl)
    }
    else if (
      hasUnloadedMatchingExternalLink(cssUrl)
      || seenExternalLinkUrls.has(cssUrl)
      || (ctx.stylesheets?.some(href => canonicalizeStylesheetUrl(href) === cssUrl) ?? false)
    ) {
      seenExternalLinkUrls.add(cssUrl)
      if (!failedStylesheetsMap.has(cssUrl))
        recordFailedStylesheet(cssUrl)
    }
    else {
      failedStylesheetsMap.delete(cssUrl)
    }
  }
}

async function ensureRequiredStylesheetsLoaded(ctx: LoadContext, allowFallback = false) {
  const pending: string[] = []
  for (const cssUrl of getRequiredStylesheets(ctx)) {
    if (isStylesheetLoaded(cssUrl))
      failedStylesheetsMap.delete(cssUrl)
    else
      pending.push(cssUrl)
  }
  if (pending.length === 0)
    return

  const retryUtils = await loadRetryUtils().catch(() => null)
  if (isStaleLoad(ctx))
    return
  if (!retryUtils) {
    if (allowFallback)
      return
    throw new Error(`Failed to load required stylesheet: ${pending[0]}`)
  }
  const { reloadStylesheetWithRetry } = retryUtils

  await Promise.all(pending.map(async (cssUrl) => {
    const attempt = Math.max(retryCount.value, failedStylesheetsMap.get(cssUrl) ?? 1)
    try {
      await reloadStylesheetWithRetry(cssUrl, attempt)
      if (!isStaleLoad(ctx))
        failedStylesheetsMap.delete(cssUrl)
    }
    catch (error) {
      if (!isStaleLoad(ctx))
        recordFailedStylesheet(cssUrl)
      throw error
    }
  }))
}

async function loadComponentModule(ctx: LoadContext): Promise<Component | { default: Component } | null> {
  if (fatalModuleRetryError !== null)
    throw fatalModuleRetryError

  await ensureRequiredStylesheetsLoaded(ctx, true)
  if (isStaleLoad(ctx))
    return null

  let canonicalGraphWasLinked = false
  let linkedEntryModuleUrl: string | undefined
  if (retryCount.value > 0 && !hasPendingExternalStylesheets(ctx)) {
    const retryUtils = await loadRetryUtils().catch(() => null)
    if (isStaleLoad(ctx))
      return null

    if (retryUtils) {
      let target: { entryUrl: string, exportName?: string, unsupportedTransform?: boolean } | null = null
      if (ctx.entryUrl) {
        const canonical = retryUtils.resolveEntryUrlWithImportMap(ctx.entryUrl, ctx.loaderBaseUrl)
        if (canonical) {
          const sharedTerminalErr = retryUtils.getTerminalModuleError(canonical)
          if (sharedTerminalErr !== undefined) {
            fatalModuleRetryError = sharedTerminalErr
            throw sharedTerminalErr
          }
          if (retryUtils.hasRecognizedDynamicImportLoader(ctx.loader))
            target = { entryUrl: canonical, ...retryUtils.resolveDynamicImportExportSelector(ctx.loader) }
        }
      }
      else {
        target = retryUtils.resolveDynamicImportTarget(ctx.loader, ctx.loaderBaseUrl)
      }

      if (target && !target.unsupportedTransform) {
        const sharedTerminalErr = retryUtils.getTerminalModuleError(target.entryUrl)
        if (sharedTerminalErr !== undefined) {
          fatalModuleRetryError = sharedTerminalErr
          throw sharedTerminalErr
        }
        if (hadModuleFailure) {
          const linkState = await retryUtils.probeCanonicalModuleLinkState(target.entryUrl, { requireSentinelMatch: true })
          if (isStaleLoad(ctx))
            return null
          if (linkState === 'linked') {
            canonicalGraphWasLinked = true
            linkedEntryModuleUrl = target.entryUrl
          }
          else if (linkState === 'unloadable' || linkState === 'link-error') {
            try {
              const rawMod = await retryUtils.importModuleWithRetry(target.entryUrl, retryCount.value, {
                initialFailedDepUrls: [...failedDepUrls],
                integrityMap: effectiveIntegrityMap.value,
              })
              if (target.exportName) {
                if (rawMod && typeof rawMod === 'object' && target.exportName in rawMod)
                  return (rawMod as Record<string, unknown>)[target.exportName] as Component
                throw new Error(`Recovered module does not provide expected export "${target.exportName}"`)
              }
              return rawMod as Component | { default: Component }
            }
            catch (retryErr) {
              if (!isStaleLoad(ctx) && retryUtils.isRecoveryFallbackError(retryErr)) {
                target = null
              }
              else {
                if (
                  !isStaleLoad(ctx)
                  && !retryUtils.isStylesheetPreloadError(retryErr)
                  && !retryUtils.isRecoverableModuleLoadError(retryErr)
                  && !retryUtils.isRetryableLinkError(retryErr)
                ) {
                  fatalModuleRetryError = retryErr
                }
                throw retryErr
              }
            }
          }
        }
      }
    }
  }

  const existingLinks = typeof document !== 'undefined'
    ? new Set(Array.from(document.getElementsByTagName('link')))
    : null
  const scope = globalThis as {
    __valaxyLazyCssDepCollector__?: Set<string>
  }
  const prevCollector = scope.__valaxyLazyCssDepCollector__
  const collectedCssDeps = new Set<string>()
  scope.__valaxyLazyCssDepCollector__ = collectedCssDeps

  let loaderPromise: ReturnType<LazyComponentLoader>
  try {
    loaderPromise = ctx.loader()
  }
  finally {
    if (prevCollector instanceof Set) {
      for (const href of collectedCssDeps)
        prevCollector.add(href)
      scope.__valaxyLazyCssDepCollector__ = prevCollector
    }
    else {
      delete scope.__valaxyLazyCssDepCollector__
    }
  }

  const recordedDeps = new Set<string>()
  const recordedExternalDeps = new Set<string>()
  const attachLinkListeners = (canonicalCssUrl: string, link: HTMLLinkElement) => {
    link.addEventListener('load', () => {
      failedStylesheetsMap.delete(canonicalCssUrl)
    }, { once: true })
    link.addEventListener('error', () => {
      if (!failedStylesheetsMap.has(canonicalCssUrl))
        recordFailedStylesheet(canonicalCssUrl)
    }, { once: true })
  }

  const recordSynchronousDeps = () => {
    for (const href of collectedCssDeps) {
      const canonicalCssUrl = canonicalizeSameOriginStylesheetUrl(href)
      if (canonicalCssUrl) {
        if (prevCollector instanceof Set)
          prevCollector.add(href)
        recordedDeps.add(canonicalCssUrl)
        recordLoaderStylesheet(ctx, canonicalCssUrl)
        continue
      }
      const externalCssUrl = canonicalizeStylesheetUrl(href)
      if (externalCssUrl) {
        if (prevCollector instanceof Set)
          prevCollector.add(href)
        recordedExternalDeps.add(externalCssUrl)
        recordExternalLoaderStylesheet(ctx, externalCssUrl)
      }
    }

    if (typeof document !== 'undefined' && existingLinks) {
      for (const link of Array.from(document.getElementsByTagName('link'))) {
        if (!isStylesheetRel(link.getAttribute?.('rel') ?? link.rel) || link.disabled || link.hasAttribute?.('disabled') || link.sheet?.disabled)
          continue
        const href = link.href || link.getAttribute('href')
        if (!href)
          continue
        const canonicalCssUrl = canonicalizeSameOriginStylesheetUrl(href)
        if (canonicalCssUrl) {
          const isNewLink = !existingLinks.has(link)
          if (!isNewLink && !recordedDeps.has(canonicalCssUrl))
            continue

          recordLoaderStylesheet(ctx, canonicalCssUrl)
          if (isNewLink || !link.sheet)
            attachLinkListeners(canonicalCssUrl, link)
          continue
        }
        const externalCssUrl = canonicalizeStylesheetUrl(href)
        if (!externalCssUrl)
          continue
        const isNewLink = !existingLinks.has(link)
        if (!isNewLink && !recordedExternalDeps.has(externalCssUrl))
          continue
        recordExternalLoaderStylesheet(ctx, externalCssUrl)
        seenExternalLinkUrls.add(externalCssUrl)
        if (isNewLink || !link.sheet)
          attachLinkListeners(externalCssUrl, link)
      }
    }
  }

  recordSynchronousDeps()

  try {
    const mod = await loaderPromise
    if (isStaleLoad(ctx))
      return null
    recordWeakMapCssDeps(ctx, '__valaxyLazyModuleCssDeps__', mod, false)
    await ensureRequiredStylesheetsLoaded(ctx)
    if (isStaleLoad(ctx))
      return null
    syncExternalStylesheetsAfterLoad(ctx)
    if (hasPendingExternalStylesheets(ctx)) {
      const missingUrl = getExternalStylesheets(ctx).find(url => !isAnyOriginStylesheetLoaded(url))
      throw new Error(`Unable to preload CSS for ${missingUrl ?? 'https://invalid.invalid/external.css'}`)
    }
    return mod
  }
  catch (error) {
    const retryUtils = await loadRetryUtils().catch(() => null)
    if (isStaleLoad(ctx))
      throw error
    const isCssError = retryUtils ? retryUtils.isStylesheetPreloadError(error) : isFallbackCssError(error)
    if (canonicalGraphWasLinked && !isCssError) {
      retryUtils?.markNonReplayableEvalError(error)
      if (linkedEntryModuleUrl)
        retryUtils?.recordTerminalModuleError(linkedEntryModuleUrl, error)
      fatalModuleRetryError = error
    }
    const recordedFromMeta = recordWeakMapCssDeps(ctx, '__valaxyLazyErrorCssDeps__', error, isCssError)
    if (!recordedFromMeta && isCssError) {
      const cssUrl = extractSameOriginStylesheetUrl(error)
      if (cssUrl) {
        recordLoaderStylesheet(ctx, cssUrl)
        if (!isStylesheetLoaded(cssUrl) && !failedStylesheetsMap.has(cssUrl))
          recordFailedStylesheet(cssUrl)
      }
      else {
        const externalCssUrl = extractStylesheetUrl(error)
        if (externalCssUrl) {
          recordExternalLoaderStylesheet(ctx, externalCssUrl)
          if (!isAnyOriginStylesheetLoaded(externalCssUrl) && !failedStylesheetsMap.has(externalCssUrl))
            recordFailedStylesheet(externalCssUrl)
        }
      }
    }
    throw error
  }
}

function getActiveElementInsideHost(): HTMLElement | null {
  if (typeof document === 'undefined' || !hostRef.value)
    return null

  const active = document.activeElement
  if (active instanceof HTMLElement && hostRef.value.contains(active))
    return active

  return null
}

interface FocusIntent {
  shouldRestore: boolean
  href: string | null
  rawHref: string | null
  previousActive: Element | null
}

function captureFocusIntent(): FocusIntent {
  const active = getActiveElementInsideHost()
  const previousActive = typeof document !== 'undefined' ? document.activeElement : null
  if (!active)
    return { shouldRestore: false, href: null, rawHref: null, previousActive }

  const anchor = active.tagName?.toUpperCase() === 'A'
    ? active as HTMLAnchorElement
    : (active.closest?.('a[href]') as HTMLAnchorElement | null) ?? null
  if (!anchor)
    return { shouldRestore: true, href: null, rawHref: null, previousActive }

  return {
    shouldRestore: true,
    href: anchor.href || null,
    rawHref: anchor.getAttribute?.('href') || null,
    previousActive,
  }
}

function tryFocus(el: HTMLElement | null | undefined): boolean {
  if (!el || !el.isConnected || el.hasAttribute('inert') || Boolean(el.closest?.('[inert], [hidden]')))
    return false
  el.focus({ preventScroll: true })
  return typeof document !== 'undefined' && document.activeElement === el
}

async function focusLoadedContent(intent?: FocusIntent, expectedGeneration?: number) {
  await nextTick()
  if (disposed || !hostRef.value || (expectedGeneration !== undefined && expectedGeneration !== loadGeneration))
    return

  const currentActive = typeof document !== 'undefined' ? document.activeElement : null
  if (
    currentActive instanceof HTMLElement
    && currentActive.isConnected
    && currentActive !== document.body
    && currentActive !== document.documentElement
    && currentActive !== hostRef.value
    && currentActive !== intent?.previousActive
  ) {
    return
  }

  if (intent?.href || intent?.rawHref) {
    const anchors = hostRef.value.querySelectorAll<HTMLAnchorElement>('a[href]')
    for (const anchor of anchors) {
      const rawHref = anchor.getAttribute?.('href') || null
      if (((intent.href && anchor.href === intent.href) || (intent.rawHref && rawHref === intent.rawHref)) && tryFocus(anchor))
        return
    }
  }

  for (const candidate of hostRef.value.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) {
    if (tryFocus(candidate))
      return
  }

  // Keep keyboard focus anchored near the loaded widget if no candidate could receive focus.
  if (!hostRef.value.hasAttribute('tabindex')) {
    hostRef.value.setAttribute('tabindex', '-1')
    hostRef.value.addEventListener('blur', () => {
      hostRef.value?.removeAttribute('tabindex')
    }, { once: true })
  }
  hostRef.value.focus({ preventScroll: true })
}

async function restoreErrorFocus(focusedBeforeError: HTMLElement | null, expectedGeneration?: number) {
  if (!focusedBeforeError)
    return

  await nextTick()
  if (disposed || focusedBeforeError.isConnected || (expectedGeneration !== undefined && expectedGeneration !== loadGeneration))
    return

  for (const candidate of hostRef.value?.querySelectorAll<HTMLElement>(
    '.lazy-viewport-retry, button.lazy-viewport-inline-trigger, .lazy-viewport-inline-trigger[tabindex="0"], .lazy-viewport-inline-trigger button:not(:disabled), .lazy-viewport-inline-trigger a[href]',
  ) ?? []) {
    if (tryFocus(candidate))
      return
  }
}

function handleStaleLoadExit(ctx: LoadContext): boolean {
  if (!isStaleLoad(ctx))
    return false
  if (!disposed && ctx.generation === loadGeneration) {
    status.value = 'idle'
    void activate()
  }
  return true
}

async function activate() {
  if (disposed || status.value === 'loading' || status.value === 'loaded')
    return

  const loadCtx = createLoadContext()
  teardownViewportObserver()
  status.value = 'loading'

  const cached = getCachedComponent(loadCtx)
  if (cached) {
    try {
      await ensureRequiredStylesheetsLoaded(loadCtx, true)
      if (handleStaleLoadExit(loadCtx))
        return
      if (hasPendingRequiredStylesheets(loadCtx) || hasPendingExternalStylesheets(loadCtx, true)) {
        const mod = await loadComponentModule(loadCtx)
        if (handleStaleLoadExit(loadCtx) || mod === null)
          return
      }
    }
    catch (error) {
      const retryUtils = await loadRetryUtils().catch(() => null)
      if (handleStaleLoadExit(loadCtx))
        return
      const isCssError = retryUtils ? retryUtils.isStylesheetPreloadError(error) : isFallbackCssError(error)
      if (isCssError) {
        const sameOriginCssUrl = extractSameOriginStylesheetUrl(error)
        if (sameOriginCssUrl) {
          recordLoaderStylesheet(loadCtx, sameOriginCssUrl)
          if (!isStylesheetLoaded(sameOriginCssUrl) && !failedStylesheetsMap.has(sameOriginCssUrl))
            recordFailedStylesheet(sameOriginCssUrl)
        }
        else {
          hasUnknownExternalStylesheetFailure = true
          const externalCssUrl = extractStylesheetUrl(error)
          if (externalCssUrl) {
            recordExternalLoaderStylesheet(loadCtx, externalCssUrl)
            if (!failedStylesheetsMap.has(externalCssUrl))
              recordFailedStylesheet(externalCssUrl)
          }
        }
      }
      const focusedBeforeError = getActiveElementInsideHost()
      status.value = 'error'
      if (import.meta.env.DEV)
        console.warn(`[ValaxyLazyViewport] Failed to restore stylesheets for "${loadCtx.componentName || 'component'}":`, error)
      await restoreErrorFocus(focusedBeforeError, loadCtx.generation)
      return
    }
    if (handleStaleLoadExit(loadCtx))
      return

    const focusIntent = captureFocusIntent()
    teardownInlineDomObserver()
    resolved.value = cached
    status.value = 'loaded'
    if (focusIntent.shouldRestore)
      await focusLoadedContent(focusIntent, loadCtx.generation)
    return
  }

  try {
    const mod = await loadComponentModule(loadCtx)
    if (handleStaleLoadExit(loadCtx) || mod === null)
      return

    hadModuleFailure = false
    hasUnknownExternalStylesheetFailure = false
    fatalModuleRetryError = null
    failedDepUrls.clear()
    const rawCandidate = (typeof mod === 'object' && mod !== null && 'default' in mod) ? mod.default : mod
    if (!rawCandidate || Object.prototype.toString.call(rawCandidate) === '[object Module]')
      throw new Error(`Failed to resolve component export for "${loadCtx.componentName || 'component'}"`)
    const comp = markRaw(rawCandidate as Component)
    setCachedComponent(loadCtx, comp)

    const focusIntent = captureFocusIntent()
    teardownInlineDomObserver()
    resolved.value = comp
    status.value = 'loaded'
    if (focusIntent.shouldRestore)
      await focusLoadedContent(focusIntent, loadCtx.generation)
  }
  catch (error) {
    const retryUtils = await loadRetryUtils().catch(() => null)
    if (handleStaleLoadExit(loadCtx))
      return

    const isCssError = retryUtils ? retryUtils.isStylesheetPreloadError(error) : isFallbackCssError(error)
    if (isCssError) {
      const sameOriginCssUrl = extractSameOriginStylesheetUrl(error)
      if (sameOriginCssUrl) {
        recordLoaderStylesheet(loadCtx, sameOriginCssUrl)
        if (!isStylesheetLoaded(sameOriginCssUrl) && !failedStylesheetsMap.has(sameOriginCssUrl))
          recordFailedStylesheet(sameOriginCssUrl)
      }
      else {
        hasUnknownExternalStylesheetFailure = true
        const externalCssUrl = extractStylesheetUrl(error)
        if (externalCssUrl) {
          recordExternalLoaderStylesheet(loadCtx, externalCssUrl)
          if (!failedStylesheetsMap.has(externalCssUrl))
            recordFailedStylesheet(externalCssUrl)
        }
      }
    }
    else if (retryUtils?.isNonReplayableEvalError(error)) {
      hadModuleFailure = false
      failedDepUrls.clear()
      fatalModuleRetryError = error
    }
    else if (
      (retryUtils ? retryUtils.isRecoverableModuleLoadError(error) : error instanceof TypeError)
      || retryUtils?.isRetryableLinkError(error)
      || error instanceof SyntaxError
      || (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'SyntaxError')
    ) {
      hadModuleFailure = true
      const failedUrl = retryUtils?.extractSameOriginModuleUrl(error)
      if (failedUrl)
        failedDepUrls.add(failedUrl)
    }
    else {
      hadModuleFailure = false
      failedDepUrls.clear()
    }
    const focusedBeforeError = getActiveElementInsideHost()
    status.value = 'error'
    if (import.meta.env.DEV)
      console.warn(`[ValaxyLazyViewport] Failed to load "${loadCtx.componentName || 'component'}":`, error)
    await restoreErrorFocus(focusedBeforeError, loadCtx.generation)
  }
}

// `beforeprint` triggers an async import that may not finish before the browser
// captures its print snapshot; components that must appear when cold should pass `#placeholder` or `inline`.
function handleBeforePrint() {
  void activate()
}

function retry() {
  if (status.value !== 'error')
    return
  retryCount.value += 1
  status.value = 'idle'
  void activate()
}

function handlePrimaryAction() {
  if (status.value === 'error') {
    retry()
    return
  }
  void activate()
}

function reloadPage() {
  if (typeof window !== 'undefined')
    window.location.reload()
}

onErrorCaptured((error) => {
  if (import.meta.env.DEV)
    console.warn(`[ValaxyLazyViewport] Runtime error in "${props.componentName || 'component'}":`, error)

  if (status.value === 'loading') {
    const focusedBeforeError = getActiveElementInsideHost()
    status.value = 'error'
    void restoreErrorFocus(focusedBeforeError)
    return false
  }
})

function syncViewportObserver() {
  if (disposed || status.value !== 'idle') {
    teardownViewportObserver()
    return
  }
  if (props.eager || typeof IntersectionObserver === 'undefined') {
    teardownViewportObserver()
    void activate()
    return
  }
  const el = hostRef.value
  if (!el) {
    teardownViewportObserver()
    return
  }
  if (observer && observedHostEl === el && observedRootMargin === props.rootMargin)
    return

  if (!observer || observedRootMargin !== props.rootMargin) {
    teardownViewportObserver()
    observedRootMargin = props.rootMargin
    const activeObserver = new IntersectionObserver(
      (entries) => {
        if (disposed || observer !== activeObserver || !observedHostEl)
          return
        if (entries.some(entry => entry.isIntersecting && (!entry.target || entry.target === observedHostEl)))
          void activate()
      },
      { rootMargin: props.rootMargin },
    )
    observer = activeObserver
  }
  else if (observedHostEl) {
    observer.unobserve(observedHostEl)
  }

  observedHostEl = el
  observer.observe(el)
}

watch(
  [() => props.loader, () => props.entryUrl, () => getCurrentIntegrityScopeKey()],
  () => {
    loadGeneration += 1
    teardownViewportObserver()
    hadModuleFailure = false
    hasUnknownExternalStylesheetFailure = false
    fatalModuleRetryError = null
    failedDepUrls.clear()
    resolved.value = null
    retryCount.value = 0
    status.value = 'idle'
  },
)

watch(
  [hostRef, () => props.rootMargin, () => props.eager, () => props.loader, () => props.entryUrl, () => getCurrentIntegrityScopeKey()],
  () => syncViewportObserver(),
  { flush: 'post' },
)

watch(
  [inlineTriggerRef, () => props.inline, status],
  () => {
    syncInlineDomState()
    setupInlineDomObserver()
  },
  { flush: 'post' },
)

onMounted(() => {
  window.addEventListener('beforeprint', handleBeforePrint)

  syncInlineDomState()
  setupInlineDomObserver()
  syncViewportObserver()
})

onUpdated(() => {
  syncInlineDomState()
  setupInlineDomObserver()
})

onBeforeUnmount(() => {
  disposed = true
  unsubscribeDomIntegrity?.()
  teardownInlineDomObserver()
  teardownViewportObserver()
  if (typeof window !== 'undefined')
    window.removeEventListener('beforeprint', handleBeforePrint)
})
</script>

<script lang="ts">
export { VALAXY_LAZY_INTEGRITY_MAP_KEY } from '../utils/lazy-css-check'
</script>

<template>
  <RenderColdScope
    v-slot="cold"
    :active="status !== 'loaded' || !resolved"
    :inline="inline"
    :slots="$slots"
    :placeholder-args="{ activate: handlePrimaryAction, status }"
  >
    <component
      :is="inline ? 'span' : 'div'"
      ref="hostRef"
      v-bind="$attrs"
      class="lazy-viewport"
      :class="{
        'is-inline': inline,
        'is-rich': Boolean($slots.placeholder),
        'has-print-fallback': Boolean(cold.printFallbackText),
        'is-loaded': status === 'loaded',
      }"
      :data-lazy-component="componentName"
      :data-lazy-state="status"
      :style="status !== 'loaded' && minHeight ? { minHeight } : undefined"
    >
      <component :is="resolved" v-if="status === 'loaded' && resolved" v-bind="componentProps">
        <template v-for="slotName in getForwardedSlotNames($slots)" :key="slotName" #[slotName]="slotProps">
          <slot :name="slotName" v-bind="slotProps || {}" />
        </template>
      </component>

      <span v-else-if="inline" class="lazy-viewport-inline-fallback">
        <span
          ref="inlineTriggerRef"
          class="lazy-viewport-inline-trigger"
          :role="isInlineTriggerInteractive(cold.ssrInlineInteractive) ? 'button' : undefined"
          :tabindex="isInlineTriggerInteractive(cold.ssrInlineInteractive) ? 0 : undefined"
          :aria-busy="status === 'loading' || undefined"
          :aria-disabled="status === 'loading' || undefined"
          @click="handlePrimaryAction"
          @keydown.enter.self.prevent="handlePrimaryAction"
          @keydown.space.self.prevent="handlePrimaryAction"
        >
          <RenderVNodes v-if="$slots.placeholder" :nodes="cold.placeholderNodes" />
          <template v-else>{{ cold.inlineText || label || t('lazy.load_component') }}</template>
        </span>
        <span v-if="status === 'error'" class="lazy-viewport-inline-error" role="status">
          <span class="lazy-viewport-hint">
            {{ retryCount > 0 ? t('lazy.inline_error_reload_hint') : t('lazy.inline_error_hint') }}
          </span>
          <button
            v-if="!hasInteractiveAncestor"
            type="button"
            class="lazy-viewport-retry lazy-viewport-reload"
            @click="reloadPage"
          >
            {{ t('lazy.reload_page') }}
          </button>
        </span>
      </span>

      <div
        v-else
        class="lazy-viewport-placeholder"
        :class="{
          'lazy-viewport-placeholder-rich': Boolean($slots.placeholder),
          'lazy-viewport-error': status === 'error',
          'not-prose': !$slots.placeholder,
        }"
        :aria-busy="status === 'loading'"
      >
        <div class="lazy-viewport-head" :class="{ 'not-prose': Boolean($slots.placeholder) }">
          <div class="lazy-viewport-meta">
            <span v-if="label" class="lazy-viewport-label">{{ label }}</span>
            <span class="lazy-viewport-hint" :role="status === 'error' ? 'status' : undefined">
              <template v-if="status === 'error'">
                {{ retryCount > 0 ? t('lazy.error_reload_hint') : t('lazy.error_hint') }}
              </template>
              <template v-else-if="status === 'loading'">
                {{ t('lazy.loading') }}
              </template>
              <template v-else-if="$slots.placeholder">
                {{ t('lazy.rich_placeholder_hint') }}
              </template>
              <template v-else>
                {{ t('lazy.placeholder_hint') }}
              </template>
            </span>
          </div>

          <div class="lazy-viewport-actions">
            <button
              type="button"
              class="lazy-viewport-load-btn"
              :class="{ 'lazy-viewport-retry': status === 'error' }"
              :aria-disabled="status === 'loading' || undefined"
              @click="handlePrimaryAction"
            >
              <template v-if="status === 'error'">
                {{ t('lazy.retry') }}
              </template>
              <template v-else-if="status === 'loading'">
                {{ t('lazy.loading_short') }}
              </template>
              <template v-else-if="$slots.placeholder">
                {{ t('lazy.load_card') }}
              </template>
              <template v-else>
                {{ label ? t('lazy.load_named_component', { label }) : t('lazy.load_component') }}
              </template>
            </button>

            <button
              v-if="status === 'error'"
              type="button"
              class="lazy-viewport-retry lazy-viewport-reload"
              @click="reloadPage"
            >
              {{ t('lazy.reload_page') }}
            </button>
          </div>
        </div>

        <div v-if="$slots.placeholder" class="lazy-viewport-static">
          <slot name="placeholder" :activate="handlePrimaryAction" :status="status" />
        </div>
        <div v-else-if="cold.printFallbackText" class="lazy-viewport-print-fallback">
          {{ cold.printFallbackText }}
        </div>
      </div>
    </component>
  </RenderColdScope>
</template>

<style scoped>
.lazy-viewport {
  display: block;
  width: 100%;
  max-width: 100%;
}

.lazy-viewport.is-inline {
  display: inline;
  width: auto;
}

.lazy-viewport-print-fallback {
  display: none;
}

.lazy-viewport-placeholder {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem 0.75rem;
  min-height: inherit;
  margin: 1.5rem 0;
  padding: 0.9rem 1rem;
  border: 1px dashed var(--va-c-divider, rgb(128 128 128 / 0.25));
  border-radius: var(--va-card-border-radius, 0.5rem);
  background: var(--va-c-bg-soft, transparent);
  color: var(--va-c-text-3, inherit);
  font-size: 0.8125rem;
  line-height: 1.5;
  box-sizing: border-box;
}

.lazy-viewport-placeholder-rich {
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  padding: 0;
  overflow: hidden;
}

.lazy-viewport-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem 0.75rem;
  width: 100%;
  box-sizing: border-box;
}

.lazy-viewport-placeholder-rich > .lazy-viewport-head {
  padding: 0.65rem 0.9rem;
  border-bottom: 1px dashed var(--va-c-divider, rgb(128 128 128 / 0.25));
}

.lazy-viewport-static {
  padding: 0.75rem 1rem;
  color: var(--va-c-text-2, inherit);
  font-size: 0.84rem;
  line-height: 1.65;
}

.lazy-viewport-static :deep(ul) {
  margin: 0;
  padding-left: 1.2rem;
}

.lazy-viewport-static :deep(li + li) {
  margin-top: 0.35rem;
}

.lazy-viewport-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.6rem;
  min-width: 0;
}

.lazy-viewport-label {
  color: var(--va-c-text-2, inherit);
  font-weight: 600;
}

.lazy-viewport-hint {
  color: var(--va-c-text-3, inherit);
  font-size: 0.75rem;
}

.lazy-viewport-actions {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
}

.lazy-viewport-inline-error {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  margin-left: 0.45rem;
}

.lazy-viewport-load-btn,
.lazy-viewport-retry {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2rem;
  padding: 0.25rem 0.7rem;
  border: 1px solid var(--va-c-divider, rgb(128 128 128 / 0.25));
  border-radius: var(--va-card-border-radius, 0.5rem);
  background: transparent;
  color: var(--va-c-link, var(--va-c-primary, currentcolor));
  font-family: inherit;
  font-size: 0.78rem;
  font-weight: 500;
  cursor: pointer;
}

.lazy-viewport-load-btn:hover:not([aria-disabled='true']),
.lazy-viewport-retry:hover:not(:disabled) {
  background: rgb(128 128 128 / 0.08);
}

.lazy-viewport-load-btn[aria-disabled='true'] {
  opacity: 0.65;
  cursor: progress;
}

.lazy-viewport-load-btn:focus-visible,
.lazy-viewport-retry:focus-visible,
.lazy-viewport-inline-trigger:focus-visible {
  outline: 2px solid var(--va-c-primary, currentcolor);
  outline-offset: 2px;
}

.lazy-viewport-inline-trigger {
  display: inline;
  padding: 0;
  margin: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  font: inherit;
  line-height: inherit;
  text-align: inherit;
  cursor: pointer;
}

@media (pointer: coarse) {
  .lazy-viewport-load-btn,
  .lazy-viewport-retry {
    min-height: 44px;
  }
}

@media print {
  .lazy-viewport:not(.is-loaded) {
    min-height: 0 !important;
  }

  .lazy-viewport:not(.is-loaded, .is-inline, .is-rich, .has-print-fallback) {
    display: none;
  }

  .lazy-viewport.is-rich:not(.is-loaded) .lazy-viewport-placeholder,
  .lazy-viewport.has-print-fallback:not(.is-loaded) .lazy-viewport-placeholder {
    display: block;
    min-height: 0;
    margin: 0.75rem 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
  }

  .lazy-viewport.has-print-fallback:not(.is-loaded) .lazy-viewport-print-fallback {
    display: block;
  }

  .lazy-viewport.is-rich:not(.is-loaded) .lazy-viewport-head,
  .lazy-viewport.is-rich:not(.is-loaded) .lazy-viewport-static :deep(button),
  .lazy-viewport.is-rich.is-inline:not(.is-loaded) .lazy-viewport-inline-trigger :deep(button),
  .lazy-viewport.has-print-fallback:not(.is-loaded) .lazy-viewport-head,
  .lazy-viewport.is-inline:not(.is-loaded) .lazy-viewport-inline-error {
    display: none;
  }
}
</style>
