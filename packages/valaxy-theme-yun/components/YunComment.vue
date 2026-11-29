<script lang="ts" setup>
import type { ComponentPublicInstance } from 'vue'
import { getAddonModule, isEmptyAddon, useFrontmatter, useRuntimeConfig, useSiteConfig } from 'valaxy'
import * as addonWalineModule from 'valaxy-addon-waline'
import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

const { t } = useI18n()
const route = useRoute()
const frontmatter = useFrontmatter()
const siteConfig = useSiteConfig()
const runtimeConfig = useRuntimeConfig()
const supportCommentAddons = ['valaxy-addon-waline', 'valaxy-addon-twikoo', 'valaxy-addon-artalk']

const commentSystems = computed(() => {
  return supportCommentAddons.filter(addonName => runtimeConfig.value.addons[addonName]).map(addonName => addonName.split('-')[2])
})
const shouldLazyMount = computed(() => {
  if (typeof frontmatter.value.lazyComment === 'boolean')
    return frontmatter.value.lazyComment
  return siteConfig.value.comment?.lazy === true
})

const activeComment = ref(commentSystems.value[0])
watch(commentSystems, (systems) => {
  if (!activeComment.value || !systems.includes(activeComment.value))
    activeComment.value = systems[0]
})

const routeVisitPath = computed(() => route.path.replace(/\/$/, '') || '/')

const currentApp = getCurrentInstance()?.appContext.app

let retainedWalineVisitPath = ''
let cleanupWalineVisitClaim: (() => void) | undefined

function releaseWalineVisitClaim() {
  cleanupWalineVisitClaim?.()
  cleanupWalineVisitClaim = undefined
  retainedWalineVisitPath = ''
}

function retainWalineVisitClaim() {
  if (typeof window === 'undefined' || isEmptyAddon(addonWalineModule))
    return
  const currentVisitPath = routeVisitPath.value
  const mod = getAddonModule<typeof import('valaxy-addon-waline')>(addonWalineModule)
  if (typeof mod.retainWalinePageviewVisitsForRoute !== 'function')
    return
  const ownerApp = mod.bindWalineAppVisitScope?.(currentApp, route)
  const retained = mod.retainWalinePageviewVisitsForRoute(currentVisitPath, ownerApp)
  if (!retained)
    return
  const prevClaim = cleanupWalineVisitClaim
  cleanupWalineVisitClaim = retained
  retainedWalineVisitPath = currentVisitPath
  prevClaim?.()
}

watch(activeComment, (next, prev) => {
  if (prev === 'waline' && next !== 'waline')
    retainWalineVisitClaim()
}, { flush: 'pre' })

watch(routeVisitPath, (nextPath) => {
  if (retainedWalineVisitPath && retainedWalineVisitPath !== nextPath)
    releaseWalineVisitClaim()
}, { flush: 'pre' })

const commentHostRef = shallowRef<HTMLElement>()
const commentProviderRef = shallowRef<HTMLElement>()
const commentSlotRef = shallowRef<HTMLElement>()

function setCommentHostRef(el: Element | ComponentPublicInstance | null) {
  commentHostRef.value = el instanceof HTMLElement ? el : undefined
}
const isActivated = shallowRef(!shouldLazyMount.value)
const isProviderMounted = shallowRef(!shouldLazyMount.value)
const hasExternalComment = shallowRef(false)

let observer: IntersectionObserver | undefined
let contentObserver: MutationObserver | undefined
let cardObserver: MutationObserver | undefined
let printMediaQuery: MediaQueryList | undefined
let activationTarget: HTMLElement | undefined

const CONCRETE_COMMENT_ELEMENT_SELECTOR = 'iframe, textarea, input, button, a[href], canvas, table, [data-comment-ready="true"]'
const STRUCTURAL_COMMENT_SELECTOR = `${CONCRETE_COMMENT_ELEMENT_SELECTOR}, article, ul > li, ol > li`
const VISIBLE_DESCENDANT_MEDIA_SELECTOR = 'img, svg, canvas, video, picture, iframe, [role="img"]'

function isElementSubtreeHidden(node: Element, root: HTMLElement, includeRoot = true): boolean {
  let cur: Element | null = node
  while (cur) {
    if (!includeRoot && cur === root)
      break
    if (cur.hasAttribute('hidden') || cur.getAttribute('aria-hidden') === 'true')
      return true
    if (cur instanceof HTMLElement && cur.style.display === 'none')
      return true
    if (typeof getComputedStyle === 'function' && getComputedStyle(cur).display === 'none')
      return true
    if (cur === root)
      break
    cur = cur.parentElement
  }
  return false
}

function isElementSelfVisible(node: Element, root: HTMLElement, includeRoot = true): boolean {
  if (typeof getComputedStyle === 'function' && node.isConnected) {
    const vis = getComputedStyle(node).visibility
    if (vis === 'hidden' || vis === 'collapse')
      return false
    if (vis === 'visible')
      return true
  }
  let cur: Element | null = node
  while (cur) {
    if (!includeRoot && cur === root)
      break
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

function isVisibleCommentNode(node: Element, root: HTMLElement, includeRoot = true): boolean {
  return !isElementSubtreeHidden(node, root, includeRoot) && isElementSelfVisible(node, root, includeRoot)
}

function hasVisibleTextContent(node: Node, root: HTMLElement, includeRoot = true): boolean {
  if (node.nodeType === Node.TEXT_NODE) {
    if (!node.textContent?.trim().length)
      return false
    return !node.parentElement || isVisibleCommentNode(node.parentElement, root, includeRoot)
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element
    const tag = el.tagName.toLowerCase()
    if (tag === 'script' || tag === 'style' || tag === 'template' || tag === 'noscript')
      return false
    if (isElementSubtreeHidden(el, root, includeRoot))
      return false
    return Array.from(el.childNodes).some(child => hasVisibleTextContent(child, root, includeRoot))
  }
  return false
}

function hasVisibleRenderableContent(node: Element, root: HTMLElement, includeRoot = true): boolean {
  if (hasVisibleTextContent(node, root, includeRoot))
    return true
  for (const child of node.querySelectorAll(VISIBLE_DESCENDANT_MEDIA_SELECTOR)) {
    if (isVisibleCommentNode(child, root, includeRoot))
      return true
  }
  return false
}

function isMeaningfulCommentElement(node: Element, root: HTMLElement, includeRoot = true): boolean {
  if (isElementSubtreeHidden(node, root, includeRoot))
    return false
  const tag = node.tagName.toLowerCase()
  if (tag === 'a' || tag === 'table')
    return hasVisibleRenderableContent(node, root, includeRoot)
  if (tag === 'input')
    return isVisibleCommentNode(node, root, includeRoot) && (node.getAttribute('type') ?? '').trim().toLowerCase() !== 'hidden'
  if (isVisibleCommentNode(node, root, includeRoot))
    return true
  return hasVisibleRenderableContent(node, root, includeRoot)
}

function getContentVisibilityRoot(target: HTMLElement): { root: HTMLElement, includeRoot: boolean } {
  const cardEl = commentHostRef.value?.closest<HTMLElement>('.yun-comment')
  if (cardEl && cardEl.contains(target))
    return { root: cardEl, includeRoot: false }
  return { root: target, includeRoot: true }
}

function hasMeaningfulCommentContent(el: HTMLElement): boolean {
  const { root, includeRoot } = getContentVisibilityRoot(el)
  for (const node of el.querySelectorAll(CONCRETE_COMMENT_ELEMENT_SELECTOR)) {
    if (isMeaningfulCommentElement(node, root, includeRoot))
      return true
  }
  for (const node of el.querySelectorAll('article, ul > li, ol > li')) {
    if (!isElementSubtreeHidden(node, root, includeRoot) && hasVisibleRenderableContent(node, root, includeRoot))
      return true
  }
  return false
}

function hasRenderedCommentContent(el: HTMLElement | undefined): boolean {
  if (!el)
    return false
  if (commentSystems.value.length === 0) {
    const { root, includeRoot } = getContentVisibilityRoot(el)
    return Boolean(hasVisibleTextContent(el, root, includeRoot) || hasMeaningfulCommentContent(el))
  }
  // Provider wrappers may show plain loading notices or empty containers before real UI mounts.
  return hasMeaningfulCommentContent(el)
}

function hasExternalCommentMount(cardEl: HTMLElement | null | undefined): boolean {
  if (!cardEl)
    return false
  for (const node of Array.from(cardEl.querySelectorAll<HTMLElement>(`${STRUCTURAL_COMMENT_SELECTOR}, .utterances, .utterances-frame`))) {
    if (commentHostRef.value?.contains(node))
      continue
    if (node.classList.contains('utterances')) {
      const hasVisibleFrame = Array.from(node.querySelectorAll('iframe, .utterances-frame'))
        .some(frame => isVisibleCommentNode(frame, cardEl, false))
      if (!isElementSubtreeHidden(node, cardEl, false) && (hasVisibleFrame || hasVisibleRenderableContent(node, cardEl, false)))
        return true
      continue
    }
    const tag = node.tagName.toLowerCase()
    if (tag === 'article' || tag === 'li') {
      if (!isElementSubtreeHidden(node, cardEl, false) && hasVisibleRenderableContent(node, cardEl, false))
        return true
      continue
    }
    if (isMeaningfulCommentElement(node, cardEl, false))
      return true
  }
  return false
}

function getCommentContentTarget(): HTMLElement | undefined {
  return commentSystems.value.length > 0 ? commentProviderRef.value : commentSlotRef.value
}

function teardownContentObserver() {
  contentObserver?.disconnect()
  contentObserver = undefined
  cardObserver?.disconnect()
  cardObserver = undefined
}

function recomputeCommentReadiness() {
  if (!shouldLazyMount.value) {
    isProviderMounted.value = true
    hasExternalComment.value = false
    return
  }
  const cardEl = commentHostRef.value?.closest<HTMLElement>('.yun-comment')
  hasExternalComment.value = hasExternalCommentMount(cardEl)
  if (!isActivated.value) {
    isProviderMounted.value = false
    return
  }
  const el = getCommentContentTarget()
  isProviderMounted.value = el ? hasRenderedCommentContent(el) : false
}

function trackCommentContentMount() {
  teardownContentObserver()
  if (!shouldLazyMount.value) {
    isProviderMounted.value = true
    hasExternalComment.value = false
    return
  }
  const cardEl = commentHostRef.value?.closest<HTMLElement>('.yun-comment')
  if (cardEl && typeof MutationObserver !== 'undefined') {
    const syncExternal = () => {
      hasExternalComment.value = hasExternalCommentMount(cardEl)
    }
    syncExternal()
    const activeCardObserver = new MutationObserver((records) => {
      if (cardObserver !== activeCardObserver)
        return
      if (commentHostRef.value && records.every(record => commentHostRef.value!.contains(record.target)))
        return
      syncExternal()
    })
    cardObserver = activeCardObserver
    activeCardObserver.observe(cardEl, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-comment-ready', 'type', 'href', 'hidden', 'aria-hidden', 'style', 'class'],
    })
  }
  else {
    hasExternalComment.value = hasExternalCommentMount(cardEl)
  }

  if (!isActivated.value) {
    isProviderMounted.value = false
    return
  }
  const el = getCommentContentTarget()
  const syncReady = () => {
    isProviderMounted.value = hasRenderedCommentContent(getCommentContentTarget())
  }
  if (!el || typeof MutationObserver === 'undefined') {
    isProviderMounted.value = Boolean(el)
    return
  }
  syncReady()

  // Keep observing across both empty <-> ready transitions so transiently cleared/reloading providers re-hide in print.
  const activeObserver = new MutationObserver(() => {
    if (contentObserver !== activeObserver)
      return
    syncReady()
  })
  contentObserver = activeObserver
  activeObserver.observe(el, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['data-comment-ready', 'type', 'href', 'hidden', 'aria-hidden', 'style', 'class'],
  })
  for (let cur = el.parentElement; cur && cur !== cardEl; cur = cur.parentElement) {
    activeObserver.observe(cur, {
      attributes: true,
      attributeFilter: ['data-comment-ready', 'hidden', 'aria-hidden', 'style', 'class'],
    })
  }
}

function hasFocusInsideHost() {
  if (typeof document === 'undefined' || !commentHostRef.value)
    return false

  const active = document.activeElement
  if (!active)
    return false

  return active === commentHostRef.value
    || (typeof commentHostRef.value.contains === 'function' && commentHostRef.value.contains(active as Node))
}

function teardownLazyObserver() {
  activationTarget?.removeEventListener('yun:activate-comment', handleActivateEvent)
  activationTarget = undefined
  observer?.disconnect()
  observer = undefined
}

function activateComments(onHostFocus?: (host: HTMLElement, focusHost: () => void) => void) {
  if (isActivated.value)
    return

  if (hasFocusInsideHost() && commentHostRef.value) {
    const host = commentHostRef.value
    const focusHost = () => {
      host.focus({ preventScroll: true })
    }
    if (onHostFocus)
      onHostFocus(host, focusHost)
    else
      focusHost()
  }

  isActivated.value = true
  observer?.disconnect()
  observer = undefined
}

function handleActivateEvent(event: Event) {
  const detail = (event as CustomEvent<{ onHostFocus?: (host: HTMLElement, focusHost: () => void) => void } | undefined>).detail
  activateComments(detail?.onHostFocus)
}

function setupLazyObserver() {
  teardownLazyObserver()

  if (!shouldLazyMount.value || isActivated.value)
    return

  activationTarget = commentHostRef.value?.closest<HTMLElement>('.yun-comment') ?? commentHostRef.value
  activationTarget?.addEventListener('yun:activate-comment', handleActivateEvent)

  if (typeof IntersectionObserver === 'undefined') {
    activateComments()
    return
  }

  const currentObserver = new IntersectionObserver(
    (entries) => {
      if (observer !== currentObserver)
        return
      if (entries.some(entry => entry.isIntersecting))
        activateComments()
    },
    { rootMargin: '600px 0px' },
  )
  observer = currentObserver

  if (commentHostRef.value)
    observer.observe(commentHostRef.value)
}

watch([shouldLazyMount, routeVisitPath], ([enabled, nextVisitPath]) => {
  if (retainedWalineVisitPath && retainedWalineVisitPath !== nextVisitPath)
    releaseWalineVisitClaim()
  else if (enabled && activeComment.value === 'waline')
    retainWalineVisitClaim()
  teardownLazyObserver()
  teardownContentObserver()
  if (!enabled)
    commentHostRef.value = undefined
  isActivated.value = !enabled
  isProviderMounted.value = !enabled
  hasExternalComment.value = false
}, { flush: 'pre' })

watch([shouldLazyMount, () => route.path], ([enabled]) => {
  if (enabled)
    setupLazyObserver()
}, { flush: 'post' })

watch([isActivated, shouldLazyMount, () => route.path, activeComment, () => commentSystems.value.length, commentHostRef, commentProviderRef, commentSlotRef], () => {
  trackCommentContentMount()
}, { flush: 'post' })

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeprint', recomputeCommentReadiness)
    printMediaQuery = window.matchMedia?.('print')
    printMediaQuery?.addEventListener?.('change', recomputeCommentReadiness)
  }
  if (shouldLazyMount.value) {
    setupLazyObserver()
    trackCommentContentMount()
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined')
    window.removeEventListener('beforeprint', recomputeCommentReadiness)
  printMediaQuery?.removeEventListener?.('change', recomputeCommentReadiness)
  printMediaQuery = undefined
  releaseWalineVisitClaim()
  teardownLazyObserver()
  teardownContentObserver()
})
</script>

<template>
  <YunCard
    w="full"
    p="4"
    class="comment yun-comment sm:p-6 lg:px-12 xl:px-16"
    :class="{ 'is-unloaded': shouldLazyMount && !hasExternalComment && (!isActivated || !isProviderMounted) }"
  >
    <div
      :ref="shouldLazyMount ? setCommentHostRef : undefined"
      :class="shouldLazyMount && !hasExternalComment ? 'yun-comment-host' : 'w-full'"
      :tabindex="shouldLazyMount && !hasExternalComment ? -1 : undefined"
      :data-comment-activated="shouldLazyMount ? isActivated : undefined"
      :data-comment-ready="shouldLazyMount ? (isProviderMounted || hasExternalComment) : undefined"
    >
      <ClientOnly>
        <div v-if="!shouldLazyMount || isActivated" class="yun-comment-content">
          <div v-if="commentSystems.length > 1" class="flex justify-end w-full mb-2">
            <YunSelect v-model="activeComment" :options="commentSystems" compact />
          </div>
          <div ref="commentProviderRef" class="yun-comment-provider">
            <YunWaline v-if="activeComment === 'waline'" />
            <YunTwikoo v-if="activeComment === 'twikoo'" />
            <YunArtalk v-if="activeComment === 'artalk'" />
          </div>
          <div v-if="$slots.default" ref="commentSlotRef" class="yun-comment-extra">
            <slot />
          </div>
        </div>

        <div v-else-if="!hasExternalComment" class="yun-comment-placeholder">
          <p class="yun-comment-placeholder-text">
            {{ t('theme.commentPlaceholder') }}
          </p>
          <button type="button" class="yun-comment-load-btn" @click="activateComments()">
            {{ t('theme.loadComments') }}
          </button>
        </div>

        <template v-if="shouldLazyMount" #fallback>
          <div class="yun-comment-placeholder">
            <p class="yun-comment-placeholder-text">
              {{ t('theme.commentPlaceholder') }}
            </p>
          </div>
        </template>
      </ClientOnly>
    </div>
  </YunCard>
</template>

<style lang="scss">
.yun-comment-host,
.yun-comment-content {
  width: 100%;
}

.yun-comment-host {
  min-height: 220px;
}

.yun-comment-host:focus {
  outline: none;
}

.yun-comment-host:focus-visible {
  outline: 2px solid var(--yun-focus-color, currentcolor);
  outline-offset: 4px;
  border-radius: 0.375rem;
}

.yun-comment-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  min-height: 220px;
  color: var(--va-c-text-3);
  font-size: 0.875rem;
  text-align: center;
}

.yun-comment-placeholder-text {
  margin: 0;
}

.yun-comment-load-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 2.25rem;
  padding: 0.35rem 0.9rem;
  border: 1px solid var(--yun-surface-line, rgb(128 128 128 / 0.25));
  border-radius: var(--yun-action-btn-radius, 0.625rem);
  background: transparent;
  color: var(--va-c-link);
  font-family: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
}

.yun-comment-load-btn:focus-visible {
  outline: 2px solid var(--yun-focus-color, currentcolor);
  outline-offset: 2px;
}

.comment {
  h1 {
    font-size: 2rem;
    font-weight: 600;
    margin-bottom: 1rem;
  }

  h2 {
    font-size: 1.75rem;
    font-weight: 600;
    margin-bottom: 1rem;
  }

  h3 {
    font-size: 1.5rem;
    font-weight: 600;
    margin-bottom: 1rem;
  }

  h4 {
    font-size: 1.2rem;
    font-weight: 600;
    margin-bottom: 1rem;
  }

  h5 {
    font-size: 1rem;
    font-weight: 600;
    margin-bottom: 1rem;
  }

  h6 {
    font-size: 0.875rem;
    font-weight: 600;
    margin-bottom: 1rem;
  }

  ul {
    list-style: disc;
    margin-left: 1rem;
    margin-bottom: 1rem;
  }

  ol {
    list-style: decimal;
    margin-left: 1rem;
    margin-bottom: 1rem;
  }
}

@media print {
  .yun-comment.is-unloaded {
    display: none;
  }

  .yun-comment-host {
    min-height: 0;
  }

  .yun-comment-placeholder {
    display: none;
  }
}
</style>
