// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineAsyncComponent, defineComponent, h, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { syncWalineMetaCounts } from '../../packages/valaxy-addon-waline/client/meta'
import ClientOnly from '../../packages/valaxy/client/components/ClientOnly'

const mocks = vi.hoisted(() => ({
  frontmatter: { value: {} as Record<string, any> },
  siteConfig: { value: { comment: { enable: true, lazy: false } } as Record<string, any> },
  runtimeConfig: { value: { addons: { 'valaxy-addon-waline': true } } as Record<string, any> },
  route: { path: '/posts/a' },
  pageviewAbort: vi.fn(),
  commentAbort: vi.fn(),
  pageviewCount: vi.fn(),
  commentCount: vi.fn(),
  walineInit: vi.fn(() => ({ update: vi.fn(), destroy: vi.fn() })),
}))

vi.mock('valaxy', () => ({
  defineValaxyAddon: (fn: any) => fn,
  getAddonModule: (addon: any) => addon,
  isEmptyAddon: (addon: any) => Boolean(addon && addon.name === 'virtual:valaxy-addons:empty'),
  useAddonConfig: (name: string) => computed(() => mocks.runtimeConfig.value.addons[name]),
  useAppStore: () => ({ isDark: false }),
  useFrontmatter: () => computed(() => mocks.frontmatter.value),
  usePostCollections: () => computed(() => []),
  useScreenSize: () => ({}),
  useSiteConfig: () => computed(() => mocks.siteConfig.value),
  useRuntimeConfig: () => computed(() => mocks.runtimeConfig.value),
  useValaxyConfig: () => computed(() => ({ themeConfig: { sidebar: [] } })),
  useWindowScrollY: () => ref(0),
}))

vi.mock('valaxy-addon-waline', async () => ({
  ...(await import('../../packages/valaxy-addon-waline/client/index')),
  name: 'valaxy-addon-waline',
}))

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
}))

vi.mock('@waline/client/pageview', () => ({
  pageviewCount: (opts: any) => {
    mocks.pageviewCount(opts)
    return mocks.pageviewAbort
  },
}))

vi.mock('@waline/client/comment', () => ({
  commentCount: (opts: any) => {
    mocks.commentCount(opts)
    return mocks.commentAbort
  },
}))

vi.mock('@waline/client', () => ({
  pageviewCount: (opts: any) => {
    mocks.pageviewCount(opts)
    return mocks.pageviewAbort
  },
  commentCount: (opts: any) => {
    mocks.commentCount(opts)
    return mocks.commentAbort
  },
  init: (opts: any) => mocks.walineInit(opts),
}))

vi.mock('@waline/client/waline.css?url', () => ({
  default: 'https://www.yunyoujun.cn/assets/waline.css',
}))

const YunCommentPromise = import('../../packages/valaxy-theme-yun/components/YunComment.vue')
const YunProjectsLayoutPromise = import('../../packages/valaxy-theme-yun/layouts/projects.vue')
const YunDocsLayoutPromise = import('../../packages/valaxy-theme-yun/layouts/docs.vue')
const YunMainHeaderAfterPromise = import('../../packages/valaxy-theme-yun/components/layout/YunMainHeaderAfter.vue')
const YunPostMetaPromise = import('../../packages/valaxy-theme-yun/components/YunPostMeta.vue')
const YunWalineMetaPromise = import('../../packages/valaxy-theme-yun/components/third/YunWalineMeta.vue')
const YunWalinePublicPromise = import('../../packages/valaxy-theme-yun/components/third/YunWaline.vue')
const WalineClientPromise = import('../../packages/valaxy-addon-waline/components/WalineClient.vue')

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const requireFromValaxy = createRequire(resolve(rootDir, 'packages/valaxy/package.json'))
const yaml = requireFromValaxy('js-yaml') as { load: (src: string) => Record<string, any> }
const zhMessages = yaml.load(readFileSync(resolve(rootDir, 'packages/valaxy-theme-yun/locales/zh-CN.yml'), 'utf-8'))
const enMessages = yaml.load(readFileSync(resolve(rootDir, 'packages/valaxy-theme-yun/locales/en.yml'), 'utf-8'))

const YunCardStub = defineComponent({
  name: 'YunCard',
  setup(_, { attrs, slots }) {
    return () => h('div', { ...attrs, class: ['yun-card-stub', attrs.class] }, slots.default?.())
  },
})

const YunSelectStub = defineComponent({
  name: 'YunSelect',
  setup() {
    return () => h('div', { class: 'yun-select-stub' })
  },
})

const YunPostStatusIconsStub = defineComponent({
  name: 'YunPostStatusIcons',
  setup() {
    return () => null
  },
})

const YunPostDateMetaStub = defineComponent({
  name: 'YunPostDateMeta',
  setup() {
    return () => null
  },
})

const ValaxyOpenInEditorStub = defineComponent({
  name: 'ValaxyOpenInEditor',
  setup() {
    return () => null
  },
})

const YunWalineStub = defineComponent({
  name: 'YunWaline',
  setup() {
    return () => h('div', { 'class': 'yun-waline-stub', 'data-comment-ready': 'true' }, 'Waline Mounted')
  },
})

describe('valaxy-theme-yun YunComment lazy loading', () => {
  const apps: Array<ReturnType<typeof createApp>> = []
  const containers: HTMLElement[] = []

  beforeEach(() => {
    mocks.frontmatter.value = {}
    mocks.siteConfig.value = { comment: { enable: true, lazy: false } }
    mocks.runtimeConfig.value = { addons: { 'valaxy-addon-waline': true } }
    mocks.route.path = '/posts/a'
    mocks.pageviewAbort.mockClear()
    mocks.commentAbort.mockClear()
    mocks.pageviewCount.mockClear()
    mocks.commentCount.mockClear()
    mocks.walineInit.mockClear()
  })

  afterEach(() => {
    while (apps.length)
      apps.pop()?.unmount()
    while (containers.length)
      containers.pop()?.remove()
    document.head.querySelectorAll('link[data-valaxy-waline-style]').forEach(el => el.remove())
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function mountComment(locale: 'zh-CN' | 'en' = 'zh-CN') {
    const YunComment = (await YunCommentPromise).default
    const routePath = ref(mocks.route.path)
    Object.defineProperty(mocks.route, 'path', {
      configurable: true,
      get: () => routePath.value,
      set: (val: string) => {
        routePath.value = val
      },
    })

    const frontmatterRef = ref(mocks.frontmatter.value)
    const siteConfigRef = ref(mocks.siteConfig.value)
    Object.defineProperty(mocks.frontmatter, 'value', {
      configurable: true,
      get: () => frontmatterRef.value,
      set: (val: Record<string, any>) => {
        frontmatterRef.value = val
      },
    })
    Object.defineProperty(mocks.siteConfig, 'value', {
      configurable: true,
      get: () => siteConfigRef.value,
      set: (val: Record<string, any>) => {
        siteConfigRef.value = val
      },
    })

    const container = document.createElement('div')
    document.body.append(container)
    containers.push(container)

    const i18n = createI18n({
      legacy: false,
      locale,
      messages: {
        'zh-CN': zhMessages,
        'en': enMessages,
      },
    })

    const app = createApp(YunComment)
    app.use(i18n)
    app.component('YunCard', YunCardStub)
    app.component('ClientOnly', ClientOnly)
    app.component('YunSelect', YunSelectStub)
    app.component('YunWaline', YunWalineStub)
    app.component('YunTwikoo', YunWalineStub)
    app.component('YunArtalk', YunWalineStub)
    app.mount(container)
    apps.push(app)

    return {
      container,
      routePath,
      frontmatterRef,
      siteConfigRef,
    }
  }

  it('mounts comments eagerly by default when lazy is disabled', async () => {
    const { container } = await mountComment()
    await nextTick()

    expect(container.querySelector('.yun-comment-host')).toBeNull()
    expect(container.querySelector('.yun-comment-placeholder')).toBeNull()
    expect(container.querySelector('.yun-comment')?.classList.contains('is-unloaded')).toBe(false)
    expect(container.querySelector('.yun-waline-stub')?.textContent).toBe('Waline Mounted')
  })

  it('defers mounting with lazyComment: true and activates cleanly via custom event and button click', async () => {
    const observe = vi.fn()
    const disconnect = vi.fn()
    vi.stubGlobal('IntersectionObserver', class {
      observe = observe
      disconnect = disconnect
      unobserve() {}
      takeRecords() {
        return []
      }
    })

    mocks.frontmatter.value = { lazyComment: true }
    const { container, routePath } = await mountComment('en')
    await nextTick()

    const outerCard = container.querySelector('.yun-comment') as HTMLElement
    const host = container.querySelector('.yun-comment-host') as HTMLElement
    expect(outerCard.classList.contains('is-unloaded')).toBe(true)
    expect(host.dataset.commentActivated).toBe('false')
    expect(host.dataset.commentReady).toBe('false')
    expect(container.querySelector('.yun-waline-stub')).toBeNull()
    expect(container.querySelector('.yun-comment-placeholder-text')?.textContent?.trim()).toBe('Comments will load as you scroll here')
    const loadBtn = container.querySelector('.yun-comment-load-btn') as HTMLButtonElement
    expect(loadBtn.textContent?.trim()).toBe('Load comments')
    expect(observe).toHaveBeenCalledWith(host)

    // 1. Custom event with focus handoff activates comments when focus is inside placeholder.
    loadBtn.focus()
    const onHostFocus = vi.fn((targetHost: HTMLElement, focusHost: () => void) => {
      focusHost()
      expect(targetHost).toBe(host)
    })
    outerCard.dispatchEvent(new CustomEvent('yun:activate-comment', {
      bubbles: true,
      detail: { onHostFocus },
    }))
    await nextTick()

    expect(outerCard.classList.contains('is-unloaded')).toBe(false)
    expect(host.dataset.commentActivated).toBe('true')
    expect(host.dataset.commentReady).toBe('true')
    expect(container.querySelector('.yun-waline-stub')).toBeTruthy()
    expect(onHostFocus).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(host)
    expect(disconnect).toHaveBeenCalled()

    // 2. Navigate to another post and verify direct button click activation moves focus to host.
    routePath.value = '/posts/a-click'
    await nextTick()
    await nextTick()
    expect(outerCard.classList.contains('is-unloaded')).toBe(true)

    const secondLoadBtn = container.querySelector('.yun-comment-load-btn') as HTMLButtonElement
    secondLoadBtn.focus()
    secondLoadBtn.click()
    await nextTick()

    expect(outerCard.classList.contains('is-unloaded')).toBe(false)
    expect(host.dataset.commentActivated).toBe('true')
    expect(host.dataset.commentReady).toBe('true')
    expect(container.querySelector('.yun-waline-stub')).toBeTruthy()
    expect(document.activeElement).toBe(host)
  })

  it('respects siteConfig.comment.lazy, ignores stale queued intersection deliveries across routes, and honors per-page opt-out', async () => {
    const callbacks: IntersectionObserverCallback[] = []
    const observe = vi.fn()
    const disconnects: Array<ReturnType<typeof vi.fn>> = []
    vi.stubGlobal('IntersectionObserver', class {
      private disconnectSpy = vi.fn()

      constructor(cb: IntersectionObserverCallback) {
        callbacks.push(cb)
        disconnects.push(this.disconnectSpy)
      }

      observe = observe
      disconnect = () => this.disconnectSpy()
      unobserve() {}
      takeRecords() {
        return []
      }
    })

    mocks.siteConfig.value = { comment: { enable: true, lazy: true } }
    const { container, frontmatterRef, routePath } = await mountComment('zh-CN')
    await nextTick()

    const outerCard = container.querySelector('.yun-comment') as HTMLElement
    const host = container.querySelector('.yun-comment-host') as HTMLElement
    expect(outerCard.classList.contains('is-unloaded')).toBe(true)
    expect(host.dataset.commentActivated).toBe('false')
    expect(container.querySelector('.yun-comment-placeholder-text')?.textContent?.trim()).toBe('评论区将在滚动至此处时加载')
    expect(container.querySelector('.yun-comment-load-btn')?.textContent?.trim()).toBe('立即加载评论')
    expect(callbacks).toHaveLength(1)

    // Navigating to /posts/b swaps to a fresh observer; a late queued delivery from /posts/a's observer must be ignored.
    routePath.value = '/posts/b'
    await nextTick()
    await nextTick()
    expect(callbacks).toHaveLength(2)

    const staleRouteObserver = callbacks[0]
    staleRouteObserver([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    await nextTick()

    expect(host.dataset.commentActivated).toBe('false')
    expect(outerCard.classList.contains('is-unloaded')).toBe(true)
    expect(container.querySelector('.yun-waline-stub')).toBeNull()
    expect(disconnects[1]).not.toHaveBeenCalled()

    // Active observer for /posts/b activates cleanly.
    const currentRouteObserver = callbacks[1]
    currentRouteObserver([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    await nextTick()
    expect(host.dataset.commentActivated).toBe('true')
    expect(host.dataset.commentReady).toBe('true')
    expect(outerCard.classList.contains('is-unloaded')).toBe(false)
    expect(container.querySelector('.yun-waline-stub')).toBeTruthy()
    expect(disconnects[1]).toHaveBeenCalledTimes(1)

    // Per-page frontmatter `lazyComment: false` overrides global `siteConfig.comment.lazy: true`.
    frontmatterRef.value = { lazyComment: false }
    await nextTick()
    expect(outerCard.classList.contains('is-unloaded')).toBe(false)
    expect(container.querySelector('.yun-comment-host')).toBeNull()
    expect(container.querySelector('.yun-waline-stub')).toBeTruthy()
  })

  it('keeps unloaded print card hidden with multi-provider chooser and empty mount shells until UI renders', async () => {
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return []
      }
    })

    let resolveProvider!: (comp: any) => void
    const providerPromise = new Promise<any>((resolve) => {
      resolveProvider = resolve
    })
    const AsyncWaline = defineAsyncComponent(() => providerPromise)

    const YunComment = (await YunCommentPromise).default
    mocks.runtimeConfig.value = {
      addons: {
        'valaxy-addon-waline': true,
        'valaxy-addon-twikoo': true,
      },
    }
    mocks.frontmatter.value = { lazyComment: true }

    const container = document.createElement('div')
    document.body.append(container)
    containers.push(container)

    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { 'zh-CN': zhMessages, 'en': enMessages },
    })

    const app = createApp({
      render: () => h(YunComment, null, {
        default: () => h('p', { class: 'comment-policy' }, 'Please follow community guidelines.'),
      }),
    })
    app.use(i18n)
    app.component('YunCard', YunCardStub)
    app.component('ClientOnly', ClientOnly)
    app.component('YunSelect', YunSelectStub)
    app.component('YunWaline', AsyncWaline)
    app.component('YunTwikoo', YunWalineStub)
    app.component('YunArtalk', YunWalineStub)
    app.mount(container)
    apps.push(app)
    await nextTick()

    const outerCard = container.querySelector('.yun-comment') as HTMLElement
    const host = container.querySelector('.yun-comment-host') as HTMLElement
    const btn = container.querySelector('.yun-comment-load-btn') as HTMLButtonElement
    btn.click()
    await nextTick()
    await nextTick()

    // Chooser AND static default slot rendered, yet async provider chunk is still pending -> card must stay `.is-unloaded`.
    expect(container.querySelector('.yun-select-stub')).toBeTruthy()
    expect(container.querySelector('.yun-comment-extra .comment-policy')).toBeTruthy()
    expect(host.dataset.commentActivated).toBe('true')
    expect(host.dataset.commentReady).toBe('false')
    expect(outerCard.classList.contains('is-unloaded')).toBe(true)

    // Mounting an empty mount container, empty <section id="tcomment">, loading spinner <svg>,
    // or plain "Loading comments..." text MUST keep `.is-unloaded` true even when static default-slot content is present.
    resolveProvider(defineComponent({
      setup() {
        return () => h('div', { class: 'waline-empty-shell' }, [
          h('div', { class: 'waline-loading' }, [
            'Loading comments…',
            h('img', { src: '/spinner.gif', alt: 'loading' }),
            h('svg', { viewBox: '0 0 24 24', width: '16', height: '16' }, [
              h('circle', { cx: '12', cy: '12', r: '10' }),
            ]),
          ]),
          h('form', { class: 'empty-form' }),
          h('div', { hidden: true }, [h('button', { type: 'button' }, 'HiddenButton')]),
          h('section', { id: 'tcomment' }),
        ])
      },
    }))

    await vi.waitFor(() => expect(container.querySelector('.waline-loading')).toBeTruthy())
    await nextTick()
    expect(container.querySelector('section#tcomment')).toBeTruthy()
    expect(container.querySelector('svg')).toBeTruthy()
    expect(host.dataset.commentReady).toBe('false')
    expect(outerCard.classList.contains('is-unloaded')).toBe(true)

    // Once real interactive UI content mounts inside the provider container, `.is-unloaded` clears.
    const shell = container.querySelector('.waline-empty-shell') as HTMLElement
    const editor = Object.assign(document.createElement('textarea'), { className: 'wl-editor' })
    shell.append(editor)
    await vi.waitFor(() => expect(host.dataset.commentReady).toBe('true'))
    expect(outerCard.classList.contains('is-unloaded')).toBe(false)

    // SHOULD_FIX 3 (Round 9): Provider returning to an empty/loading shell re-applies `.is-unloaded` via persistent MutationObserver.
    editor.remove()
    await vi.waitFor(() => expect(host.dataset.commentReady).toBe('false'))
    expect(outerCard.classList.contains('is-unloaded')).toBe(true)
  })

  it('clears .is-unloaded for external Utterances mounts on .comment and characterData mutations in slot-only mode', async () => {
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return []
      }
    })

    // 1. No addon & no default slot: Utterances appending an iframe to `.comment` before lazy activation clears `.is-unloaded`.
    mocks.runtimeConfig.value = { addons: {} }
    mocks.frontmatter.value = { lazyComment: true }
    const { container: extContainer } = await mountComment('en')
    await nextTick()

    const extCard = extContainer.querySelector('.yun-comment') as HTMLElement
    expect(extCard.classList.contains('is-unloaded')).toBe(true)

    const utterancesWrap = document.createElement('div')
    utterancesWrap.className = 'utterances'
    const utterancesFrame = document.createElement('iframe')
    utterancesWrap.append(utterancesFrame)
    extCard.append(utterancesWrap)

    await vi.waitFor(() => expect(extCard.classList.contains('is-unloaded')).toBe(false))
    expect(extCard.querySelector('.yun-comment-placeholder')).toBeNull()
    expect(extCard.querySelector('.yun-comment-host')).toBeNull()

    // SHOULD_FIX 3 (Round 17): An <article> containing only hidden text and an external `.utterances`
    // containing only a hidden iframe must stay `data-comment-ready="false"` until visible content appears.
    mocks.runtimeConfig.value = { addons: {} }
    mocks.frontmatter.value = { lazyComment: true }
    const hiddenArticle = document.createElement('article')
    hiddenArticle.innerHTML = '<span hidden>Hidden article text</span>'
    const hiddenSlotContainer = document.createElement('div')
    document.body.append(hiddenSlotContainer)
    containers.push(hiddenSlotContainer)
    const i18nHidden = createI18n({
      legacy: false,
      locale: 'en',
      messages: { 'zh-CN': zhMessages, 'en': enMessages },
    })
    const YunCommentHidden = (await YunCommentPromise).default
    const showVisibleChild = ref(false)
    const hiddenSlotApp = createApp({
      render: () => h(YunCommentHidden, null, {
        default: () => h('article', [
          h('span', { hidden: true }, 'Hidden article text'),
          showVisibleChild.value ? h('p', 'Visible article text') : null,
        ]),
      }),
    })
    hiddenSlotApp.use(i18nHidden)
    hiddenSlotApp.component('YunCard', YunCardStub)
    hiddenSlotApp.component('ClientOnly', ClientOnly)
    hiddenSlotApp.component('YunSelect', YunSelectStub)
    hiddenSlotApp.mount(hiddenSlotContainer)
    apps.push(hiddenSlotApp)
    await nextTick()
    const hiddenSlotHost = hiddenSlotContainer.querySelector('.yun-comment-host') as HTMLElement
    ;(hiddenSlotHost.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
    await nextTick()
    await nextTick()
    expect(hiddenSlotHost.dataset.commentReady).toBe('false')

    const hiddenUtt = document.createElement('div')
    hiddenUtt.className = 'utterances'
    const hiddenUttFrame = document.createElement('iframe')
    hiddenUttFrame.hidden = true
    hiddenUtt.append(hiddenUttFrame)
    hiddenSlotContainer.querySelector('.yun-comment')!.append(hiddenUtt)
    await nextTick()
    expect(hiddenSlotHost.dataset.commentReady).toBe('false')

    hiddenUtt.remove()

    const collapsedArticle = document.createElement('article')
    collapsedArticle.innerHTML = '<span style="visibility: collapse">Collapsed</span>'
    hiddenSlotContainer.querySelector('.yun-comment-extra')!.append(collapsedArticle)
    await nextTick()
    expect(hiddenSlotHost.dataset.commentReady).toBe('false')
    collapsedArticle.remove()

    // SHOULD_FIX 2 (Round 18): `.yun-comment.is-unloaded { display: none }` must not hide external `.utterances` / iframe probes.
    const unloadedHideStyle = document.createElement('style')
    unloadedHideStyle.textContent = '.yun-comment.is-unloaded { display: none; }'
    document.head.append(unloadedHideStyle)
    try {
      const extUtt = document.createElement('div')
      extUtt.className = 'utterances'
      const extFrame = document.createElement('iframe')
      extUtt.append(extFrame)
      hiddenSlotContainer.querySelector('.yun-comment')!.append(extUtt)
      await vi.waitFor(() => expect(hiddenSlotHost.dataset.commentReady).toBe('true'))
      expect(hiddenSlotContainer.querySelector('.yun-comment')!.classList.contains('is-unloaded')).toBe(false)
      extUtt.remove()
    }
    finally {
      unloadedHideStyle.remove()
    }

    showVisibleChild.value = true
    await vi.waitFor(() => expect(hiddenSlotHost.dataset.commentReady).toBe('true'))
    void hiddenArticle

    // 2. Slot-only mode: updating an existing Text node (`characterData`) inside `.yun-comment-extra` clears `.is-unloaded`.
    const YunComment = (await YunCommentPromise).default
    const slotTextNode = document.createTextNode('')
    const slotContainer = document.createElement('div')
    document.body.append(slotContainer)
    containers.push(slotContainer)
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { 'zh-CN': zhMessages, 'en': enMessages },
    })
    const slotApp = createApp({
      render: () => h(YunComment, null, {
        default: () => h('div', { class: 'slot-only-box' }),
      }),
    })
    slotApp.use(i18n)
    slotApp.component('YunCard', YunCardStub)
    slotApp.component('ClientOnly', ClientOnly)
    slotApp.component('YunSelect', YunSelectStub)
    slotApp.mount(slotContainer)
    apps.push(slotApp)
    await nextTick()

    const slotCard = slotContainer.querySelector('.yun-comment') as HTMLElement
    expect(slotCard.classList.contains('is-unloaded')).toBe(true)
    ;(slotCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
    await nextTick()
    await nextTick()

    const slotBox = slotContainer.querySelector('.slot-only-box') as HTMLElement
    slotBox.append(slotTextNode)
    await nextTick()
    expect(slotCard.classList.contains('is-unloaded')).toBe(true)

    slotTextNode.data = 'Loaded slot text'
    await vi.waitFor(() => expect(slotCard.classList.contains('is-unloaded')).toBe(false))

    // SHOULD_FIX 3 (Round 19): Toggling a conditional default slot after activation updates readiness immediately.
    const showCondSlot = ref(false)
    const condContainer = document.createElement('div')
    document.body.append(condContainer)
    containers.push(condContainer)
    const condApp = createApp({
      render: () => h(YunComment, null, showCondSlot.value
        ? { default: () => h('article', 'Late slot content') }
        : {}),
    })
    condApp.use(i18n)
    condApp.component('YunCard', YunCardStub)
    condApp.component('ClientOnly', ClientOnly)
    condApp.component('YunSelect', YunSelectStub)
    condApp.mount(condContainer)
    apps.push(condApp)
    await nextTick()

    const condCard = condContainer.querySelector('.yun-comment') as HTMLElement
    const condHost = condContainer.querySelector('.yun-comment-host') as HTMLElement
    ;(condCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
    await nextTick()
    await nextTick()
    expect(condHost.dataset.commentReady).toBe('false')
    expect(condCard.classList.contains('is-unloaded')).toBe(true)

    showCondSlot.value = true
    await vi.waitFor(() => expect(condHost.dataset.commentReady).toBe('true'))
    expect(condCard.classList.contains('is-unloaded')).toBe(false)

    showCondSlot.value = false
    await vi.waitFor(() => expect(condHost.dataset.commentReady).toBe('false'))
    expect(condCard.classList.contains('is-unloaded')).toBe(true)

    // SHOULD_FIX 6 & 7 (Round 20): CSS visibility change re-checked on `beforeprint`,
    // and provider-internal mutations do NOT rescan the whole comment card.
    const hideExtraStyle = document.createElement('style')
    hideExtraStyle.textContent = '.yun-comment-extra article { display: none; }'
    document.head.append(hideExtraStyle)
    showCondSlot.value = true
    await nextTick()
    await nextTick()
    expect(condHost.dataset.commentReady).toBe('false')
    hideExtraStyle.remove()
    window.dispatchEvent(new Event('beforeprint'))
    await nextTick()
    expect(condHost.dataset.commentReady).toBe('true')
    expect(condCard.classList.contains('is-unloaded')).toBe(false)

    const provContainer = document.createElement('div')
    document.body.append(provContainer)
    containers.push(provContainer)
    const MockProv = defineComponent({
      render: () => h('div', { class: 'mock-prov' }, Array.from({ length: 50 }, (_, idx) => h('button', { class: `prov-btn prov-btn-${idx}` }, String(idx)))),
    })
    const provApp = createApp({ render: () => h(YunComment) })
    provApp.use(i18n)
    provApp.component('YunCard', YunCardStub)
    provApp.component('ClientOnly', ClientOnly)
    provApp.component('YunSelect', YunSelectStub)
    provApp.component('YunWaline', MockProv)
    mocks.siteConfig.value = { comment: { enable: true, lazy: true } }
    mocks.runtimeConfig.value = { addons: { 'valaxy-addon-waline': true } }
    provApp.mount(provContainer)
    apps.push(provApp)
    await nextTick()
    const provCard = provContainer.querySelector('.yun-comment') as HTMLElement
    ;(provCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(provCard.querySelector('.prov-btn-0')).toBeTruthy())
    const provQuerySpy = vi.spyOn(provCard, 'querySelectorAll')
    const firstProvBtn = provCard.querySelector('.prov-btn-0') as HTMLElement
    for (let i = 0; i < 10; i += 1) {
      firstProvBtn.classList.toggle('active')
      await Promise.resolve()
    }
    await nextTick()
    expect(provQuerySpy).not.toHaveBeenCalled()
    provQuerySpy.mockRestore()

    // R20 S6: Hiding `.yun-comment-content` (intermediate ancestor inside `.yun-comment` card) sets data-comment-ready="false"
    // and recalculates when visibility changes on print media entry.
    const ancestorContainer = document.createElement('div')
    document.body.append(ancestorContainer)
    containers.push(ancestorContainer)
    const hideContentStyle = document.createElement('style')
    hideContentStyle.textContent = '.yun-comment-content { display: none; }'
    document.head.append(hideContentStyle)
    const ancestorApp = createApp({
      render: () => h(YunComment, null, {
        default: () => h('article', 'AncestorVisibleText'),
      }),
    })
    ancestorApp.use(i18n)
    ancestorApp.component('YunCard', YunCardStub)
    ancestorApp.component('ClientOnly', ClientOnly)
    ancestorApp.component('YunSelect', YunSelectStub)
    mocks.siteConfig.value = { comment: { enable: true, lazy: true } }
    mocks.runtimeConfig.value = { addons: {} }
    ancestorApp.mount(ancestorContainer)
    apps.push(ancestorApp)
    await nextTick()
    const ancestorCard = ancestorContainer.querySelector('.yun-comment') as HTMLElement
    const ancestorHost = ancestorContainer.querySelector('.yun-comment-host') as HTMLElement
    ;(ancestorCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
    await nextTick()
    await nextTick()
    expect(ancestorHost.dataset.commentReady).toBe('false')
    expect(ancestorCard.classList.contains('is-unloaded')).toBe(true)

    hideContentStyle.remove()
    window.dispatchEvent(new Event('beforeprint'))
    await nextTick()
    expect(ancestorHost.dataset.commentReady).toBe('true')
    expect(ancestorCard.classList.contains('is-unloaded')).toBe(false)

    // R21 S6 + R23 #10/#12: Screen -> print media transition via computed styles (zero DOM/inline style mutation)
    // clears `.is-unloaded` via matchMedia change + beforeprint; visibility:visible children inside visibility:hidden
    // articles (including provider mode) are also recognized as visible.
    const visContainer = document.createElement('div')
    document.body.append(visContainer)
    containers.push(visContainer)
    let isPrintMedia = false
    let printMediaListener: ((ev: MediaQueryListEvent) => void) | undefined
    const origMatchMedia = window.matchMedia
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === 'print' ? isPrintMedia : false,
      media: query,
      addEventListener: (_event: string, cb: (ev: MediaQueryListEvent) => void) => {
        if (query === 'print')
          printMediaListener = cb
      },
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
    const origGetComputedStyle = window.getComputedStyle.bind(window)
    const visStyleSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const real = origGetComputedStyle(el, pseudo)
      if ((el as Element).classList?.contains('vis-media-article')) {
        return new Proxy(real, {
          get(target, prop) {
            if (prop === 'visibility')
              return isPrintMedia ? 'visible' : 'hidden'
            const val = Reflect.get(target, prop, target)
            return typeof val === 'function' ? val.bind(target) : val
          },
        })
      }
      return real
    })
    try {
      const visApp = createApp({
        render: () => h(YunComment, null, {
          default: () => h('article', { class: 'vis-media-article' }, 'MediaTransitionComment'),
        }),
      })
      visApp.use(i18n)
      visApp.component('YunCard', YunCardStub)
      visApp.component('ClientOnly', ClientOnly)
      visApp.component('YunSelect', YunSelectStub)
      visApp.mount(visContainer)
      apps.push(visApp)
      await nextTick()
      const visCard = visContainer.querySelector('.yun-comment') as HTMLElement
      const visHost = visContainer.querySelector('.yun-comment-host') as HTMLElement
      ;(visCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
      await nextTick()
      await nextTick()
      expect(visHost.dataset.commentReady).toBe('false')
      expect(visCard.classList.contains('is-unloaded')).toBe(true)

      isPrintMedia = true
      printMediaListener?.({ matches: true, media: 'print' } as MediaQueryListEvent)
      await nextTick()
      expect(visHost.dataset.commentReady).toBe('true')
      expect(visCard.classList.contains('is-unloaded')).toBe(false)

      // Independent instance triggered solely by `beforeprint` (without media query change).
      isPrintMedia = false
      const beforePrintOnlyContainer = document.createElement('div')
      document.body.append(beforePrintOnlyContainer)
      containers.push(beforePrintOnlyContainer)
      const bpApp = createApp({
        render: () => h(YunComment, null, {
          default: () => h('article', { class: 'vis-media-article vis-bp-article' }, 'BeforePrintOnlyComment'),
        }),
      })
      bpApp.use(i18n)
      bpApp.component('YunCard', YunCardStub)
      bpApp.component('ClientOnly', ClientOnly)
      bpApp.component('YunSelect', YunSelectStub)
      bpApp.mount(beforePrintOnlyContainer)
      apps.push(bpApp)
      await nextTick()
      const bpCard = beforePrintOnlyContainer.querySelector('.yun-comment') as HTMLElement
      const bpHost = beforePrintOnlyContainer.querySelector('.yun-comment-host') as HTMLElement
      ;(bpCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
      await nextTick()
      await nextTick()
      expect(bpHost.dataset.commentReady).toBe('false')
      expect(bpCard.classList.contains('is-unloaded')).toBe(true)
      isPrintMedia = true
      window.dispatchEvent(new Event('beforeprint'))
      await nextTick()
      expect(bpHost.dataset.commentReady).toBe('true')
      expect(bpCard.classList.contains('is-unloaded')).toBe(false)

      // Provider article / button with `visibility: hidden` containing `<span style="visibility: visible">VisibleChild</span>`
      const childVisContainer = document.createElement('div')
      document.body.append(childVisContainer)
      containers.push(childVisContainer)
      const childVisApp = createApp({
        render: () => h(YunComment, null, {
          default: () => h('article', { style: 'visibility: hidden' }, [
            h('span', { style: 'visibility: visible' }, 'VisibleNestedSpan'),
          ]),
        }),
      })
      childVisApp.use(i18n)
      childVisApp.component('YunCard', YunCardStub)
      childVisApp.component('ClientOnly', ClientOnly)
      childVisApp.component('YunSelect', YunSelectStub)
      childVisApp.mount(childVisContainer)
      apps.push(childVisApp)
      await nextTick()
      const childVisCard = childVisContainer.querySelector('.yun-comment') as HTMLElement
      const childVisHost = childVisContainer.querySelector('.yun-comment-host') as HTMLElement
      ;(childVisCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
      await nextTick()
      await nextTick()
      expect(childVisHost.dataset.commentReady).toBe('true')
      expect(childVisCard.classList.contains('is-unloaded')).toBe(false)

      // R24 #9: `<button style="visibility: hidden"><span style="visibility: visible">VisibleButtonLabel</span></button>` marks ready,
      // while `<button style="visibility: hidden">HiddenButtonLabel</button>` stays unloaded.
      const btnVisContainer = document.createElement('div')
      document.body.append(btnVisContainer)
      containers.push(btnVisContainer)
      const btnVisApp = createApp({
        render: () => h(YunComment, null, {
          default: () => h('button', { style: 'visibility: hidden' }, [
            h('span', { style: 'visibility: visible' }, 'VisibleButtonLabel'),
          ]),
        }),
      })
      btnVisApp.use(i18n)
      btnVisApp.component('YunCard', YunCardStub)
      btnVisApp.component('ClientOnly', ClientOnly)
      btnVisApp.component('YunSelect', YunSelectStub)
      btnVisApp.mount(btnVisContainer)
      apps.push(btnVisApp)
      await nextTick()
      const btnVisCard = btnVisContainer.querySelector('.yun-comment') as HTMLElement
      const btnVisHost = btnVisContainer.querySelector('.yun-comment-host') as HTMLElement
      ;(btnVisCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
      await nextTick()
      await nextTick()
      expect(btnVisHost.dataset.commentReady).toBe('true')
      expect(btnVisCard.classList.contains('is-unloaded')).toBe(false)

      const btnHiddenContainer = document.createElement('div')
      document.body.append(btnHiddenContainer)
      containers.push(btnHiddenContainer)
      const btnHiddenApp = createApp({
        render: () => h(YunComment, null, {
          default: () => h('button', { style: 'visibility: hidden' }, 'HiddenButtonLabel'),
        }),
      })
      btnHiddenApp.use(i18n)
      btnHiddenApp.component('YunCard', YunCardStub)
      btnHiddenApp.component('ClientOnly', ClientOnly)
      btnHiddenApp.component('YunSelect', YunSelectStub)
      btnHiddenApp.mount(btnHiddenContainer)
      apps.push(btnHiddenApp)
      await nextTick()
      const btnHiddenCard = btnHiddenContainer.querySelector('.yun-comment') as HTMLElement
      const btnHiddenHost = btnHiddenContainer.querySelector('.yun-comment-host') as HTMLElement
      ;(btnHiddenCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
      await nextTick()
      await nextTick()
      expect(btnHiddenHost.dataset.commentReady).toBe('false')
      expect(btnHiddenCard.classList.contains('is-unloaded')).toBe(true)

      // R25 #9: `<button style="visibility: hidden"><img alt="x" style="visibility: visible"></button>` marks ready,
      // while `<button style="visibility: hidden"><img alt="x"></button>` stays unloaded.
      const btnImgVisContainer = document.createElement('div')
      document.body.append(btnImgVisContainer)
      containers.push(btnImgVisContainer)
      const btnImgVisApp = createApp({
        render: () => h(YunComment, null, {
          default: () => h('button', { style: 'visibility: hidden' }, [
            h('img', { alt: 'visible-btn-img', style: 'visibility: visible' }),
          ]),
        }),
      })
      btnImgVisApp.use(i18n)
      btnImgVisApp.component('YunCard', YunCardStub)
      btnImgVisApp.component('ClientOnly', ClientOnly)
      btnImgVisApp.component('YunSelect', YunSelectStub)
      btnImgVisApp.mount(btnImgVisContainer)
      apps.push(btnImgVisApp)
      await nextTick()
      const btnImgVisCard = btnImgVisContainer.querySelector('.yun-comment') as HTMLElement
      const btnImgVisHost = btnImgVisContainer.querySelector('.yun-comment-host') as HTMLElement
      ;(btnImgVisCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
      await nextTick()
      await nextTick()
      expect(btnImgVisHost.dataset.commentReady).toBe('true')
      expect(btnImgVisCard.classList.contains('is-unloaded')).toBe(false)

      const btnImgHiddenContainer = document.createElement('div')
      document.body.append(btnImgHiddenContainer)
      containers.push(btnImgHiddenContainer)
      const btnImgHiddenApp = createApp({
        render: () => h(YunComment, null, {
          default: () => h('button', { style: 'visibility: hidden' }, [
            h('img', { alt: 'hidden-btn-img' }),
          ]),
        }),
      })
      btnImgHiddenApp.use(i18n)
      btnImgHiddenApp.component('YunCard', YunCardStub)
      btnImgHiddenApp.component('ClientOnly', ClientOnly)
      btnImgHiddenApp.component('YunSelect', YunSelectStub)
      btnImgHiddenApp.mount(btnImgHiddenContainer)
      apps.push(btnImgHiddenApp)
      await nextTick()
      const btnImgHiddenCard = btnImgHiddenContainer.querySelector('.yun-comment') as HTMLElement
      const btnImgHiddenHost = btnImgHiddenContainer.querySelector('.yun-comment-host') as HTMLElement
      ;(btnImgHiddenCard.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
      await nextTick()
      await nextTick()
      expect(btnImgHiddenHost.dataset.commentReady).toBe('false')
      expect(btnImgHiddenCard.classList.contains('is-unloaded')).toBe(true)
    }
    finally {
      visStyleSpy.mockRestore()
      window.matchMedia = origMatchMedia
    }
  })

  it('loads Waline post-header counters independently without listing-card increments, path mismatches, or stale overwrites', async () => {
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return []
      }
    })

    interface PendingFetch {
      url: string
      init?: RequestInit
      resolve: (res: Response) => void
      reject: (err: unknown) => void
    }
    const fetchCalls: PendingFetch[] = []
    const fetchStub = vi.fn((url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
      fetchCalls.push({ url, init, resolve, reject })
    }))
    vi.stubGlobal('fetch', fetchStub)

    const unhandledRejections: unknown[] = []
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      unhandledRejections.push(event.reason)
    }
    window.addEventListener('unhandledrejection', onUnhandledRejection)

    try {
      const YunPostMeta = (await YunPostMetaPromise).default
      const YunWalineMeta = (await YunWalineMetaPromise).default
      const WalineClient = (await WalineClientPromise).default
      const {
        hasActiveWalineCommentSync,
        hasActiveWalinePageviewSync,
        waitForActiveWalineCommentSync,
        waitForActiveWalinePageviewSync,
      } = await import('../../packages/valaxy-addon-waline/client/meta')

      const routePath = ref('/posts/')
      Object.defineProperty(mocks.route, 'path', {
        configurable: true,
        get: () => routePath.value,
        set: (val: string) => {
          routePath.value = val
        },
      })

      const walineOptions: Record<string, any> = {
        serverURL: 'https://waline.example',
        pageview: true,
        comment: true,
      }
      const runtimeConfigRef = ref({
        addons: {
          'valaxy-addon-waline': { options: walineOptions },
        },
      } as Record<string, any>)
      Object.defineProperty(mocks.runtimeConfig, 'value', {
        configurable: true,
        get: () => runtimeConfigRef.value,
        set: (val: Record<string, any>) => {
          runtimeConfigRef.value = val
        },
      })
      mocks.siteConfig.value = {
        comment: { enable: true, lazy: true },
        statistics: { enable: false },
      }

      const i18n = createI18n({
        legacy: false,
        locale: 'en',
        messages: {
          'zh-CN': { post: { pageview_count: 'Views', comment_count: 'Comments' }, theme: { docsMenu: 'Menu', commentPlaceholder: 'Placeholder', loadComments: 'Load comments' } },
          'en': { post: { pageview_count: 'Views', comment_count: 'Comments' }, theme: { docsMenu: 'Menu', commentPlaceholder: 'Placeholder', loadComments: 'Load comments' } },
        },
      })

      // 1. Listing cards passing `in-card` MUST trigger zero counter increments or fetches.
      const listContainer = document.createElement('div')
      document.body.append(listContainer)
      containers.push(listContainer)
      const listApp = createApp({
        render: () => h('div', [
          h(YunPostMeta, { frontmatter: { path: '/posts/card-1' }, inCard: true }),
          h(YunPostMeta, { frontmatter: { path: '/posts/card-2' }, inCard: true }),
          h(YunPostMeta, { frontmatter: { path: '/posts/card-3' }, inCard: true }),
        ]),
      })
      listApp.use(i18n)
      listApp.component('YunPostStatusIcons', YunPostStatusIconsStub)
      listApp.component('YunPostDateMeta', YunPostDateMetaStub)
      listApp.component('YunWalineMeta', YunWalineMeta)
      listApp.component('ValaxyOpenInEditor', ValaxyOpenInEditorStub)
      listApp.mount(listContainer)
      apps.push(listApp)
      await nextTick()
      await nextTick()
      expect(fetchCalls).toHaveLength(0)
      listApp.unmount()
      listContainer.remove()

      // SHOULD_FIX 3 (Round 13): Posts with `frontmatter.comment === false` or `siteConfig.comment.enable === false` must NOT send Waline requests.
      const disabledFetchStart = fetchCalls.length
      routePath.value = '/posts/comment-disabled'
      const disabledOptions = {
        serverURL: 'https://waline.example',
        pageview: true,
        comment: true,
      }
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: disabledOptions } } }
      mocks.siteConfig.value = { statistics: { enable: false }, comment: { enable: true, lazy: false } }

      const disabledContainer = document.createElement('div')
      document.body.append(disabledContainer)
      containers.push(disabledContainer)
      const disabledApp = createApp({
        render: () => h('div', [
          h(YunPostMeta, { frontmatter: { path: '/posts/comment-disabled', comment: false } }),
        ]),
      })
      disabledApp.use(i18n)
      disabledApp.component('YunPostStatusIcons', YunPostStatusIconsStub)
      disabledApp.component('YunPostDateMeta', YunPostDateMetaStub)
      disabledApp.component('YunWalineMeta', YunWalineMeta)
      disabledApp.component('ValaxyOpenInEditor', ValaxyOpenInEditorStub)
      disabledApp.mount(disabledContainer)
      apps.push(disabledApp)
      await nextTick()
      await nextTick()
      expect(fetchCalls.length - disabledFetchStart).toBe(0)

      mocks.siteConfig.value = { statistics: { enable: false }, comment: { enable: false, lazy: false } }
      const siteDisabledApp = createApp({
        render: () => h('div', [
          h(YunPostMeta, { frontmatter: { path: '/posts/comment-disabled' } }),
        ]),
      })
      const siteDisabledContainer = document.createElement('div')
      document.body.append(siteDisabledContainer)
      containers.push(siteDisabledContainer)
      siteDisabledApp.use(i18n)
      siteDisabledApp.component('YunPostStatusIcons', YunPostStatusIconsStub)
      siteDisabledApp.component('YunPostDateMeta', YunPostDateMetaStub)
      siteDisabledApp.component('YunWalineMeta', YunWalineMeta)
      siteDisabledApp.component('ValaxyOpenInEditor', ValaxyOpenInEditorStub)
      siteDisabledApp.mount(siteDisabledContainer)
      apps.push(siteDisabledApp)
      await nextTick()
      await nextTick()
      expect(fetchCalls.length - disabledFetchStart).toBe(0)

      disabledApp.unmount()
      siteDisabledApp.unmount()
      disabledContainer.remove()
      siteDisabledContainer.remove()

      // MUST_FIX 2 (Round 14) & SHOULD_FIX 7 (Round 15): With comments globally enabled, mounting the real `docs.vue`
      // header chain sends 0 Waline requests, whereas mounting `YunMainHeaderAfter` directly sends 1 POST + 1 GET.
      const YunDocsLayout = (await YunDocsLayoutPromise).default
      const YunMainHeaderAfter = (await YunMainHeaderAfterPromise).default
      const docsFetchStart = fetchCalls.length
      mocks.siteConfig.value = {
        statistics: { enable: false },
        comment: { enable: true, lazy: false },
      }
      mocks.frontmatter.value = { path: '/examples/sites' }
      routePath.value = '/examples/sites'

      const docsContainer = document.createElement('div')
      document.body.append(docsContainer)
      containers.push(docsContainer)
      const docsApp = createApp(YunDocsLayout)
      docsApp.use(i18n)
      docsApp.use(createPinia())
      docsApp.component('YunLayoutWrapper', defineComponent({
        name: 'YunLayoutWrapper',
        setup(_, { slots }) {
          return () => h('div', { class: 'yun-layout-wrapper-stub' }, slots.default?.())
        },
      }))
      docsApp.component('YunDocsSidebar', defineComponent({ name: 'YunDocsSidebar', setup: () => () => null }))
      docsApp.component('YunMainContentAfter', defineComponent({ name: 'YunMainContentAfter', setup: () => () => null }))
      docsApp.component('YunLayoutRight', defineComponent({ name: 'YunLayoutRight', setup: () => () => null }))
      docsApp.component('YunPostCategoriesAndTags', defineComponent({ name: 'YunPostCategoriesAndTags', setup: () => () => null }))
      docsApp.component('YunMainHeaderAfter', YunMainHeaderAfter)
      docsApp.component('YunPostMeta', YunPostMeta)
      docsApp.component('YunCollectionNav', defineComponent({ name: 'YunCollectionNav', setup: () => () => null }))
      docsApp.component('YunPostStatusIcons', YunPostStatusIconsStub)
      docsApp.component('YunPostDateMeta', YunPostDateMetaStub)
      docsApp.component('YunWalineMeta', YunWalineMeta)
      docsApp.component('ValaxyOpenInEditor', ValaxyOpenInEditorStub)
      docsApp.component('RouterView', defineComponent({
        name: 'RouterView',
        setup(_, { slots }) {
          const DocsPageShell = defineComponent({
            name: 'DocsPageShell',
            setup(__, { slots: pageSlots }) {
              return () => h('div', { class: 'docs-page-shell' }, [
                pageSlots['main-header-after']?.(),
                pageSlots['main-content-after']?.(),
              ])
            },
          })
          return () => slots.default?.({ Component: DocsPageShell })
        },
      }))
      docsApp.mount(docsContainer)
      apps.push(docsApp)
      await nextTick()
      await nextTick()
      expect(fetchCalls.length - docsFetchStart).toBe(0)
      docsApp.unmount()
      docsContainer.remove()

      // Direct `YunMainHeaderAfter` without `:sync-waline="false"` syncs normally (1 POST + 1 GET).
      const headerSyncPath = '/examples/sites-default'
      mocks.frontmatter.value = { path: headerSyncPath }
      routePath.value = headerSyncPath
      const headerContainer = document.createElement('div')
      document.body.append(headerContainer)
      containers.push(headerContainer)
      const headerApp = createApp(YunMainHeaderAfter)
      headerApp.use(i18n)
      headerApp.component('YunPostMeta', YunPostMeta)
      headerApp.component('YunCollectionNav', defineComponent({ name: 'YunCollectionNav', setup: () => () => null }))
      headerApp.component('YunPostCategoriesAndTags', defineComponent({ name: 'YunPostCategoriesAndTags', setup: () => () => null }))
      headerApp.component('YunPostStatusIcons', YunPostStatusIconsStub)
      headerApp.component('YunPostDateMeta', YunPostDateMetaStub)
      headerApp.component('YunWalineMeta', YunWalineMeta)
      headerApp.component('ValaxyOpenInEditor', ValaxyOpenInEditorStub)
      headerApp.mount(headerContainer)
      apps.push(headerApp)
      await vi.waitFor(() => expect(fetchCalls.length - docsFetchStart).toBe(2))
      const headerBatch = fetchCalls.slice(docsFetchStart)
      headerBatch.find(c => c.init?.method === 'POST')!.resolve(new Response(JSON.stringify({ data: [{ time: 11 }] }), { status: 200 }))
      headerBatch.find(c => !c.init?.method)!.resolve(new Response(JSON.stringify({ data: [2] }), { status: 200 }))
      await expect(waitForActiveWalinePageviewSync('https://waline.example', headerSyncPath)).resolves.toBe('ok')
      headerApp.unmount()
      headerContainer.remove()
      await Promise.resolve()
      fetchCalls.length = 0
      mocks.frontmatter.value = {}

      mocks.siteConfig.value = { statistics: { enable: false }, comment: { enable: true, lazy: true } }

      // 2. Custom `options.path` aligns both request path and span `data-path` attributes on `/posts/one/`.
      routePath.value = '/posts/one/'
      const customWalineOptions = {
        serverURL: 'https://waline.example',
        pageview: true,
        comment: true,
        path: '/custom-one',
      }
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: customWalineOptions },
        },
      }
      const detailContainer = document.createElement('div')
      document.body.append(detailContainer)
      containers.push(detailContainer)
      const showCommentClient = ref(false)
      const detailApp = createApp({
        render: () => h('div', [
          h(YunWalineMeta),
          showCommentClient.value ? h(WalineClient, { options: customWalineOptions as any }) : null,
        ]),
      })
      detailApp.use(i18n)
      detailApp.mount(detailContainer)
      apps.push(detailApp)

      await vi.waitFor(() => expect(fetchCalls).toHaveLength(2))
      const pvSpan = detailContainer.querySelector('.waline-pageview-count') as HTMLElement
      const cmSpan = detailContainer.querySelector('.waline-comment-count') as HTMLElement
      expect(pvSpan.getAttribute('data-path')).toBe('/custom-one')
      expect(cmSpan.getAttribute('data-path')).toBe('/custom-one')

      const postCustom = fetchCalls.find(c => c.init?.method === 'POST')!
      const getCustom = fetchCalls.find(c => !c.init?.method)!
      expect(JSON.parse(String(postCustom.init?.body))).toMatchObject({ path: '/custom-one', action: 'inc' })
      expect(getCustom.url).toContain('url=%2Fcustom-one')
      postCustom.resolve(new Response(JSON.stringify({ data: [{ time: 77 }] }), { status: 200 }))
      getCustom.resolve(new Response(JSON.stringify({ data: [9] }), { status: 200 }))
      await vi.waitFor(() => expect(pvSpan.textContent).toBe('77'))
      expect(cmSpan.textContent).toBe('9')
      expect(mocks.walineInit).not.toHaveBeenCalled()

      // Later activating Waline comment UI reuses header ownership without double-counting.
      showCommentClient.value = true
      await vi.waitFor(() => expect(document.head.querySelector('link[data-valaxy-waline-style]')).toBeTruthy())
      document.head.querySelector('link[data-valaxy-waline-style]')!.dispatchEvent(new Event('load'))
      await vi.waitFor(() => expect(mocks.walineInit).toHaveBeenCalledTimes(1))
      expect(mocks.pageviewCount).not.toHaveBeenCalled()
      expect(mocks.commentCount).not.toHaveBeenCalled()

      // Unmount subcase 2's static-option WalineClient before testing header-only route transitions.
      showCommentClient.value = false
      await nextTick()

      // 3. Reordered responses across routes: B settles first, late response from A (even ignoring abort signal) must not overwrite B.
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: walineOptions },
        },
      }
      routePath.value = '/posts/route-a/'
      await vi.waitFor(() => expect(fetchCalls).toHaveLength(4))
      const routeAPost = fetchCalls[2]
      const routeAGet = fetchCalls[3]

      routePath.value = '/posts/route-b/'
      await vi.waitFor(() => expect(fetchCalls).toHaveLength(6))
      expect(routeAPost.init?.signal?.aborted).toBe(true)
      expect(routeAGet.init?.signal?.aborted).toBe(true)
      const routeBPost = fetchCalls[4]
      const routeBGet = fetchCalls[5]
      routeBPost.resolve(new Response(JSON.stringify({ data: [{ time: 22 }] }), { status: 200 }))
      routeBGet.resolve(new Response(JSON.stringify({ data: [4] }), { status: 200 }))
      await vi.waitFor(() => expect(detailContainer.querySelector('.waline-pageview-count')?.textContent).toBe('22'))
      expect(detailContainer.querySelector('.waline-comment-count')?.textContent).toBe('4')

      // Deliver stale route A response after route B already rendered -> must NOT overwrite 22 with 11.
      routeAPost.resolve(new Response(JSON.stringify({ data: [{ time: 11 }] }), { status: 200 }))
      routeAGet.resolve(new Response(JSON.stringify({ data: [1] }), { status: 200 }))
      await Promise.resolve()
      await Promise.resolve()
      expect(detailContainer.querySelector('.waline-pageview-count')?.textContent).toBe('22')
      expect(detailContainer.querySelector('.waline-comment-count')?.textContent).toBe('4')

      // 4. Failed header POST releases active claim cleanly without unhandled rejection, while triggering one read-only GET lookup and retaining visit ownership so deferred WalineClient falls back read-only (`update: false`) without double-counting.
      routePath.value = '/posts/failed-post'
      await vi.waitFor(() => expect(fetchCalls).toHaveLength(8))
      fetchCalls[6].reject(new TypeError('Network error'))
      fetchCalls[7].reject(new TypeError('Network error'))
      await vi.waitFor(() => expect(fetchCalls).toHaveLength(9))
      expect(fetchCalls[8].init?.method).toBeUndefined()
      expect(decodeURIComponent(fetchCalls[8].url)).toContain('/api/article?path=/posts/failed-post')
      fetchCalls[8].reject(new TypeError('Network error'))
      await Promise.resolve()
      await Promise.resolve()
      await nextTick()
      expect(unhandledRejections).toHaveLength(0)

      await expect(waitForActiveWalinePageviewSync('https://waline.example', '/posts/failed-post')).resolves.toBe('failed')
      expect(hasActiveWalinePageviewSync('https://waline.example', '/posts/failed-post')).toBe(false)

      // Replacing the runtime config object OR updating metadata options on the same visit MUST preserve the failed pageview claim and NOT send a second POST.
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { ...walineOptions } },
        },
      }
      await nextTick()
      await nextTick()
      expect(fetchCalls).toHaveLength(9)

      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { ...walineOptions, lang: 'zh-CN' } },
        },
      }
      await vi.waitFor(() => expect(fetchCalls).toHaveLength(10))
      // Comment read GET may refetch for new lang, but pageview POST MUST NOT re-fire on the same visit.
      expect(fetchCalls[9].init?.method).toBeUndefined()
      expect(fetchCalls[9].url).toContain('/api/comment?type=count')
      fetchCalls[9].resolve(new Response(JSON.stringify({ data: [4] }), { status: 200 }))
      await nextTick()
      expect(fetchCalls).toHaveLength(10)

      const fallbackContainer = document.createElement('div')
      document.body.append(fallbackContainer)
      containers.push(fallbackContainer)
      const fallbackApp = createApp({
        render: () => h(WalineClient, { options: walineOptions as any }),
      })
      fallbackApp.use(i18n)
      fallbackApp.mount(fallbackContainer)
      apps.push(fallbackApp)

      await vi.waitFor(() => expect(mocks.pageviewCount).toHaveBeenCalledTimes(1))
      expect(mocks.pageviewCount).toHaveBeenCalledWith(expect.objectContaining({
        path: '/posts/failed-post',
        update: false,
      }))
      expect(mocks.commentCount).toHaveBeenCalledTimes(0)
      expect(mocks.walineInit).toHaveBeenCalledTimes(2)

      fallbackApp.unmount()
      fallbackContainer.remove()
      await nextTick()

      // 5. When WalineClient mounts while header sync is still pending and that header sync fails,
      //    WalineClient recovers with read-only `update: false` and aborts callbacks cleanly on unmount.
      const pendingHeaderFetchStart = fetchCalls.length
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: walineOptions },
        },
      }
      routePath.value = '/posts/inflight-fail'
      await vi.waitFor(() => expect(fetchCalls.length - pendingHeaderFetchStart).toBe(2))
      // Navigating away from `/posts/failed-post` cleared its retained visit claim.
      await expect(waitForActiveWalinePageviewSync('https://waline.example', '/posts/failed-post')).resolves.toBe('none')

      mocks.pageviewCount.mockClear()
      mocks.commentCount.mockClear()
      mocks.pageviewAbort.mockClear()
      mocks.commentAbort.mockClear()

      const inflightFailContainer = document.createElement('div')
      document.body.append(inflightFailContainer)
      containers.push(inflightFailContainer)
      const inflightFailApp = createApp({
        render: () => h(WalineClient, { options: walineOptions as any }),
      })
      inflightFailApp.use(i18n)
      inflightFailApp.mount(inflightFailContainer)
      apps.push(inflightFailApp)
      await nextTick()
      await nextTick()
      expect(mocks.pageviewCount).not.toHaveBeenCalled()
      expect(mocks.commentCount).not.toHaveBeenCalled()

      fetchCalls[pendingHeaderFetchStart].reject(new TypeError('In-flight network error'))
      fetchCalls[pendingHeaderFetchStart + 1].reject(new TypeError('In-flight network error'))

      await vi.waitFor(() => expect(mocks.pageviewCount).toHaveBeenCalledTimes(1))
      expect(mocks.pageviewCount).toHaveBeenCalledWith(expect.objectContaining({
        path: '/posts/inflight-fail',
        update: false,
      }))
      await vi.waitFor(() => expect(mocks.commentCount).toHaveBeenCalledTimes(1))

      inflightFailApp.unmount()
      inflightFailContainer.remove()
      expect(mocks.pageviewAbort).toHaveBeenCalledTimes(1)
      expect(mocks.commentAbort).toHaveBeenCalledTimes(1)

      // 6. Distinct secondary `data-path` spans fetch via read-only GET without incrementing secondary paths.
      const secondaryContainer = document.createElement('div')
      const secondaryPv = document.createElement('span')
      secondaryPv.className = 'waline-pageview-count'
      secondaryPv.dataset.path = '/posts/sidebar-related'
      const secondaryCm = document.createElement('span')
      secondaryCm.className = 'waline-comment-count'
      secondaryCm.dataset.path = '/posts/sidebar-related'
      secondaryContainer.append(secondaryPv, secondaryCm)
      document.body.append(secondaryContainer)
      containers.push(secondaryContainer)

      const secondaryFetchStart = fetchCalls.length
      routePath.value = '/posts/primary-article'
      await vi.waitFor(() => expect(fetchCalls.length - secondaryFetchStart).toBe(3))

      const secBatch = fetchCalls.slice(secondaryFetchStart)
      const primaryPost = secBatch.find(c => c.init?.method === 'POST')!
      const secondaryPvGet = secBatch.find(c => !c.init?.method && c.url.includes('/api/article?path='))!
      const multiCommentGet = secBatch.find(c => !c.init?.method && c.url.includes('/api/comment?type=count'))!

      expect(JSON.parse(String(primaryPost.init?.body))).toMatchObject({ path: '/posts/primary-article', action: 'inc' })
      expect(decodeURIComponent(secondaryPvGet.url)).toContain('path=/posts/sidebar-related')
      expect(decodeURIComponent(multiCommentGet.url)).toContain('/posts/primary-article,/posts/sidebar-related')

      primaryPost.resolve(new Response(JSON.stringify({ data: [{ time: 120 }] }), { status: 200 }))
      secondaryPvGet.resolve(new Response(JSON.stringify({ data: [{ time: 45 }] }), { status: 200 }))
      multiCommentGet.resolve(new Response(JSON.stringify({ data: [8, 3] }), { status: 200 }))

      await vi.waitFor(() => expect(detailContainer.querySelector('.waline-pageview-count')?.textContent).toBe('120'))
      expect(secondaryPv.textContent).toBe('45')
      expect(detailContainer.querySelector('.waline-comment-count')?.textContent).toBe('8')
      expect(secondaryCm.textContent).toBe('3')

      detailApp.unmount()
      detailContainer.remove()
      secondaryContainer.remove()
      await nextTick()

      // 6b. Switching selector on an active visit fetches newly matched paths via read-only GET without a second POST.
      const switchContainer = document.createElement('div')
      const switchMetaMount = document.createElement('div')
      const switchPvPrimary = document.createElement('span')
      switchPvPrimary.className = 'switch-pv'
      switchPvPrimary.textContent = ''
      switchContainer.append(switchPvPrimary, switchMetaMount)
      document.body.append(switchContainer)
      containers.push(switchContainer)
      const walineSwitchRoute = '/posts/selector-switch-primary'
      const walineSwitchSecondaryRoute = '/posts/selector-switch-related'
      const walineSwitchOpts: Record<string, any> = {
        serverURL: 'https://waline.example',
        pageview: '.switch-pv',
        comment: false,
      }
      routePath.value = walineSwitchRoute
      const walineSwitchMetaApp = createApp(YunWalineMeta)
      walineSwitchMetaApp.use(i18n)
      const walineSwitchFetchStart = fetchCalls.length
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: walineSwitchOpts },
        },
      }
      walineSwitchMetaApp.mount(switchMetaMount)
      apps.push(walineSwitchMetaApp)
      await vi.waitFor(() => expect(fetchCalls.length - walineSwitchFetchStart).toBe(1))
      const switchPost = fetchCalls[walineSwitchFetchStart]
      expect(switchPost.init?.method).toBe('POST')
      switchPost.resolve(new Response(JSON.stringify({ data: [{ time: 41 }] }), { status: 200 }))
      await vi.waitFor(() => expect(switchPvPrimary.textContent).toBe('41'))

      // Now switch selector to match `.switch-pv-next` pointing at `/posts/selector-switch-related`.
      const switchPvRelated = document.createElement('span')
      switchPvRelated.className = 'switch-pv-next'
      switchPvRelated.dataset.path = walineSwitchSecondaryRoute
      switchContainer.append(switchPvRelated)
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { ...walineSwitchOpts, pageview: '.switch-pv-next' } },
        },
      }
      await vi.waitFor(() => expect(fetchCalls.length - walineSwitchFetchStart).toBe(2))
      const switchRelatedGet = fetchCalls[walineSwitchFetchStart + 1]
      expect(switchRelatedGet.init?.method).toBeUndefined()
      expect(decodeURIComponent(switchRelatedGet.url)).toContain(`/api/article?path=${walineSwitchSecondaryRoute}`)
      switchRelatedGet.resolve(new Response(JSON.stringify({ data: [{ time: 19 }] }), { status: 200 }))
      await vi.waitFor(() => expect(switchPvRelated.textContent).toBe('19'))
      walineSwitchMetaApp.unmount()
      switchContainer.remove()

      // 6b. R21 + R23 #9: Switching selector BEFORE pageview settles fetches newly attached paths read-only,
      // AND replacing a primary counter while secondary GET is in-flight paints cached value onto the replacement on settlement.
      const pendingSwitchContainer = document.createElement('div')
      const pendingMetaMount = document.createElement('div')
      const pendingPvPrimary = document.createElement('span')
      pendingPvPrimary.className = 'pending-switch-pv'
      const pendingPvInitSecondary = document.createElement('span')
      pendingPvInitSecondary.className = 'pending-switch-pv'
      const pendingInitSecondaryRoute = '/posts/pending-init-secondary'
      pendingPvInitSecondary.dataset.path = pendingInitSecondaryRoute
      pendingSwitchContainer.append(pendingPvPrimary, pendingPvInitSecondary, pendingMetaMount)
      document.body.append(pendingSwitchContainer)
      containers.push(pendingSwitchContainer)
      const pendingRouteA = '/posts/pending-selector-primary'
      const pendingRouteB = '/posts/pending-selector-related'
      const pendingOpts: Record<string, any> = {
        serverURL: 'https://waline.example',
        pageview: '.pending-switch-pv',
        comment: false,
      }
      routePath.value = pendingRouteA
      const pendingSwitchMetaApp = createApp(YunWalineMeta)
      pendingSwitchMetaApp.use(i18n)
      const pendingSwitchFetchStart = fetchCalls.length
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: pendingOpts },
        },
      }
      pendingSwitchMetaApp.mount(pendingMetaMount)
      apps.push(pendingSwitchMetaApp)
      await vi.waitFor(() => expect(fetchCalls.length - pendingSwitchFetchStart).toBe(2))
      const pendingSwitchPost = fetchCalls[pendingSwitchFetchStart]
      const pendingInitSecGet = fetchCalls[pendingSwitchFetchStart + 1]
      expect(pendingSwitchPost.init?.method).toBe('POST')
      expect(pendingInitSecGet.init?.method).toBeUndefined()

      // Resolve primary POST while initial secondary GET is still pending, then replace primary span AND switch selector.
      pendingSwitchPost.resolve(new Response(JSON.stringify({ data: [{ time: 52 }] }), { status: 200 }))
      await vi.waitFor(() => expect(pendingPvPrimary.textContent).toBe('52'))
      pendingPvPrimary.remove()
      const replacedPrimarySpan = document.createElement('span')
      replacedPrimarySpan.className = 'pending-switch-pv-next'
      const pendingPvNext = document.createElement('span')
      pendingPvNext.className = 'pending-switch-pv-next'
      pendingPvNext.dataset.path = pendingRouteB
      pendingSwitchContainer.append(replacedPrimarySpan, pendingPvNext)
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { ...pendingOpts, pageview: '.pending-switch-pv-next' } },
        },
      }
      await nextTick()
      expect(fetchCalls.length - pendingSwitchFetchStart).toBe(2)

      // Finish initial secondary GET so `Promise.allSettled` settles: replacement gets painted with cached `'52'` and new secondary gets fetched!
      pendingInitSecGet.resolve(new Response(JSON.stringify({ data: [{ time: 11 }] }), { status: 200 }))
      await vi.waitFor(() => expect(replacedPrimarySpan.textContent).toBe('52'))
      await vi.waitFor(() => expect(fetchCalls.length - pendingSwitchFetchStart).toBe(3))
      const pendingSwitchRelatedGet = fetchCalls[pendingSwitchFetchStart + 2]
      expect(pendingSwitchRelatedGet.init?.method).toBeUndefined()
      expect(decodeURIComponent(pendingSwitchRelatedGet.url)).toContain(`/api/article?path=${pendingRouteB}`)
      pendingSwitchRelatedGet.resolve(new Response(JSON.stringify({ data: [{ time: 29 }] }), { status: 200 }))
      await vi.waitFor(() => expect(pendingPvNext.textContent).toBe('29'))
      pendingSwitchMetaApp.unmount()
      pendingSwitchContainer.remove()

      // R23 #9 (failed primary POST): A newly attached secondary path still gets fetched read-only on failed settlement.
      const failPrimaryContainer = document.createElement('div')
      const failPrimaryMount = document.createElement('div')
      const failPrimarySpan = document.createElement('span')
      failPrimarySpan.className = 'fail-primary-pv'
      failPrimaryContainer.append(failPrimarySpan, failPrimaryMount)
      document.body.append(failPrimaryContainer)
      containers.push(failPrimaryContainer)
      const failRouteA = '/posts/fail-primary-route'
      const failRouteB = '/posts/fail-secondary-route'
      routePath.value = failRouteA
      const failMetaApp = createApp(YunWalineMeta)
      failMetaApp.use(i18n)
      const failFetchStart = fetchCalls.length
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { serverURL: 'https://waline.example', pageview: '.fail-primary-pv', comment: false } },
        },
      }
      failMetaApp.mount(failPrimaryMount)
      apps.push(failMetaApp)
      await vi.waitFor(() => expect(fetchCalls.length - failFetchStart).toBe(1))
      const failPrimaryPost = fetchCalls[failFetchStart]
      const failSecSpan = document.createElement('span')
      failSecSpan.className = 'fail-secondary-pv'
      failSecSpan.dataset.path = failRouteB
      failPrimaryContainer.append(failSecSpan)
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { serverURL: 'https://waline.example', pageview: '.fail-secondary-pv', comment: false } },
        },
      }
      await nextTick()
      failPrimaryPost.reject(new Error('500'))
      await vi.waitFor(() => expect(fetchCalls.length - failFetchStart).toBe(2))
      const failSecGet = fetchCalls[failFetchStart + 1]
      expect(failSecGet.init?.method).toBeUndefined()
      expect(decodeURIComponent(failSecGet.url)).toContain(`/api/article?path=${failRouteB}`)
      failSecGet.resolve(new Response(JSON.stringify({ data: [{ time: 77 }] }), { status: 200 }))
      await vi.waitFor(() => expect(failSecSpan.textContent).toBe('77'))
      failMetaApp.unmount()
      failPrimaryContainer.remove()
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: walineOptions },
        },
      }
      await nextTick()

      // 7. Simultaneous mount order with `WalineClient` BEFORE `YunWalineMeta` still sends only 1 header POST/GET without double-counting.
      mocks.pageviewCount.mockClear()
      mocks.commentCount.mockClear()
      routePath.value = '/posts/simultaneous-check'
      const simCountBefore = fetchCalls.length
      const simultaneousContainer = document.createElement('div')
      document.body.append(simultaneousContainer)
      containers.push(simultaneousContainer)
      const simultaneousApp = createApp({
        render: () => h('div', [
          h(WalineClient, { options: walineOptions as any }),
          h(YunWalineMeta),
        ]),
      })
      simultaneousApp.use(i18n)
      simultaneousApp.mount(simultaneousContainer)
      apps.push(simultaneousApp)

      await vi.waitFor(() => expect(mocks.walineInit).toHaveBeenCalledTimes(4))
      expect(fetchCalls.length - simCountBefore).toBe(2)
      expect(mocks.pageviewCount).not.toHaveBeenCalled()
      expect(mocks.commentCount).not.toHaveBeenCalled()

      // 8. SHOULD_FIX 2: Exiting a route after an `ok` sync removes the claim so waiting later returns `none` (not `aborted`).
      simultaneousApp.unmount()
      simultaneousContainer.remove()
      await nextTick()

      const cleanupRoutePath = '/posts/cleanup-after-ok'
      const cleanupFetchStart = fetchCalls.length
      routePath.value = cleanupRoutePath
      const cleanupMetaContainer = document.createElement('div')
      document.body.append(cleanupMetaContainer)
      containers.push(cleanupMetaContainer)
      const cleanupMetaApp = createApp(YunWalineMeta)
      cleanupMetaApp.use(i18n)
      cleanupMetaApp.mount(cleanupMetaContainer)
      apps.push(cleanupMetaApp)
      await nextTick()

      await vi.waitFor(() => expect(fetchCalls.length - cleanupFetchStart).toBe(2))
      const okPost = fetchCalls.slice(cleanupFetchStart).find(c => c.init?.method === 'POST')!
      const okCommentGet = fetchCalls.slice(cleanupFetchStart).find(c => !c.init?.method)!
      okPost.resolve(new Response(JSON.stringify({ data: [{ time: 33 }] }), { status: 200 }))
      okCommentGet.resolve(new Response(JSON.stringify({ data: [5] }), { status: 200 }))

      await expect(waitForActiveWalinePageviewSync('https://waline.example', cleanupRoutePath)).resolves.toBe('ok')
      await expect(waitForActiveWalineCommentSync('https://waline.example', cleanupRoutePath)).resolves.toBe('ok')

      cleanupMetaApp.unmount()
      cleanupMetaContainer.remove()
      expect(hasActiveWalinePageviewSync('https://waline.example', cleanupRoutePath)).toBe(false)
      expect(hasActiveWalineCommentSync('https://waline.example', cleanupRoutePath)).toBe(false)
      await expect(waitForActiveWalinePageviewSync('https://waline.example', cleanupRoutePath)).resolves.toBe('none')
      await expect(waitForActiveWalineCommentSync('https://waline.example', cleanupRoutePath)).resolves.toBe('none')

      // 9. MUST_FIX 3: Successful primary pageview POST + failed secondary read GET settles `partial` so deferred WalineClient recovers read-only (`update: false`).
      const partialRoutePath = '/posts/partial-pv'
      routePath.value = partialRoutePath
      const partialSecondaryPv = document.createElement('span')
      partialSecondaryPv.className = 'waline-pageview-count'
      partialSecondaryPv.dataset.path = '/posts/partial-other'
      document.body.append(partialSecondaryPv)
      containers.push(partialSecondaryPv)

      const partialFetchStart = fetchCalls.length
      const partialMetaContainer = document.createElement('div')
      document.body.append(partialMetaContainer)
      containers.push(partialMetaContainer)
      const partialMetaApp = createApp(YunWalineMeta)
      partialMetaApp.use(i18n)
      partialMetaApp.mount(partialMetaContainer)
      apps.push(partialMetaApp)

      await vi.waitFor(() => expect(fetchCalls.length - partialFetchStart).toBe(3))
      const partialBatch = fetchCalls.slice(partialFetchStart)
      const partialPost = partialBatch.find(c => c.init?.method === 'POST')!
      const partialSecGet = partialBatch.find(c => !c.init?.method && c.url.includes('/api/article?path='))!
      const partialCmGet = partialBatch.find(c => !c.init?.method && c.url.includes('/api/comment?type=count'))!

      partialPost.resolve(new Response(JSON.stringify({ data: [{ time: 88 }] }), { status: 200 }))
      partialSecGet.resolve(new Response('Service Unavailable', { status: 503 }))
      partialCmGet.resolve(new Response(JSON.stringify({ data: [6] }), { status: 200 }))

      await expect(waitForActiveWalinePageviewSync('https://waline.example', partialRoutePath)).resolves.toBe('partial')
      await vi.waitFor(() => expect(partialMetaContainer.querySelector('.waline-pageview-count')?.textContent).toBe('88'))

      // MUST_FIX 2 (Round 7): Late primary span mounted during a `partial` outage MUST still receive cached primary count `'88'` immediately
      // before read-only fallback fetches missing secondary counters.
      const latePartialPrimaryPv = document.createElement('span')
      latePartialPrimaryPv.className = 'waline-pageview-count'
      latePartialPrimaryPv.dataset.path = partialRoutePath
      document.body.append(latePartialPrimaryPv)
      containers.push(latePartialPrimaryPv)

      mocks.pageviewCount.mockClear()
      mocks.commentCount.mockClear()
      const deferredClientContainer = document.createElement('div')
      document.body.append(deferredClientContainer)
      containers.push(deferredClientContainer)
      const deferredClientApp = createApp({
        render: () => h(WalineClient, { options: walineOptions as any }),
      })
      deferredClientApp.use(i18n)
      deferredClientApp.mount(deferredClientContainer)
      apps.push(deferredClientApp)

      await vi.waitFor(() => expect(mocks.pageviewCount).toHaveBeenCalledTimes(1))
      expect(latePartialPrimaryPv.textContent).toBe('88')
      expect(mocks.pageviewCount).toHaveBeenCalledWith(expect.objectContaining({
        path: partialRoutePath,
        update: false,
      }))
      expect(mocks.commentCount).not.toHaveBeenCalled()

      // Clean up subcase 9 DOM and ownership before subcase 10.
      partialMetaApp.unmount()
      deferredClientApp.unmount()
      partialMetaContainer.remove()
      partialSecondaryPv.remove()
      latePartialPrimaryPv.remove()
      deferredClientContainer.remove()
      await nextTick()

      // 10. SHOULD_FIX (Round 6): Late-rendered counter spans added after an `ok` header sync fill cached paths immediately
      //     and trigger read-only lookups for newly added secondary paths without incrementing the visit again.
      const lateRoutePath = '/posts/late-counters'
      routePath.value = lateRoutePath
      const lateFetchStart = fetchCalls.length
      const lateMetaContainer = document.createElement('div')
      document.body.append(lateMetaContainer)
      containers.push(lateMetaContainer)
      const lateMetaApp = createApp(YunWalineMeta)
      lateMetaApp.use(i18n)
      lateMetaApp.mount(lateMetaContainer)
      apps.push(lateMetaApp)

      await vi.waitFor(() => expect(fetchCalls.length - lateFetchStart).toBe(2))
      const lateBatch = fetchCalls.slice(lateFetchStart)
      const latePost = lateBatch.find(c => c.init?.method === 'POST')!
      const lateCmGet = lateBatch.find(c => !c.init?.method && c.url.includes('/api/comment?type=count'))!
      latePost.resolve(new Response(JSON.stringify({ data: [{ time: 55 }] }), { status: 200 }))
      lateCmGet.resolve(new Response(JSON.stringify({ data: [12] }), { status: 200 }))

      await expect(waitForActiveWalinePageviewSync('https://waline.example', lateRoutePath)).resolves.toBe('ok')
      await expect(waitForActiveWalineCommentSync('https://waline.example', lateRoutePath)).resolves.toBe('ok')

      // Late spans inserted between header settlement and WalineClient mount: one for already-fetched path, one for a new secondary path.
      const lateSpansContainer = document.createElement('div')
      const lateCachedPv = document.createElement('span')
      lateCachedPv.className = 'waline-pageview-count'
      lateCachedPv.dataset.path = lateRoutePath
      const lateCachedCm = document.createElement('span')
      lateCachedCm.className = 'waline-comment-count'
      lateCachedCm.dataset.path = lateRoutePath
      const lateSecondaryPv = document.createElement('span')
      lateSecondaryPv.className = 'waline-pageview-count'
      lateSecondaryPv.dataset.path = '/posts/late-secondary'
      const lateSecondaryCm = document.createElement('span')
      lateSecondaryCm.className = 'waline-comment-count'
      lateSecondaryCm.dataset.path = '/posts/late-secondary'
      lateSpansContainer.append(lateCachedPv, lateCachedCm, lateSecondaryPv, lateSecondaryCm)
      document.body.append(lateSpansContainer)
      containers.push(lateSpansContainer)

      mocks.pageviewCount.mockClear()
      mocks.commentCount.mockClear()
      const lateClientContainer = document.createElement('div')
      document.body.append(lateClientContainer)
      containers.push(lateClientContainer)
      const lateClientApp = createApp({
        render: () => h(WalineClient, { options: walineOptions as any }),
      })
      lateClientApp.use(i18n)
      lateClientApp.mount(lateClientContainer)
      apps.push(lateClientApp)

      await vi.waitFor(() => expect(mocks.pageviewCount).toHaveBeenCalledTimes(1))
      await vi.waitFor(() => expect(mocks.commentCount).toHaveBeenCalledTimes(1))
      expect(lateCachedPv.textContent).toBe('55')
      expect(lateCachedCm.textContent).toBe('12')
      expect(mocks.pageviewCount).toHaveBeenCalledWith(expect.objectContaining({
        path: lateRoutePath,
        update: false,
      }))
      expect(mocks.commentCount).toHaveBeenCalledWith(expect.objectContaining({
        path: lateRoutePath,
      }))

      lateMetaApp.unmount()
      lateClientApp.unmount()
      lateMetaContainer.remove()
      lateSpansContainer.remove()
      lateClientContainer.remove()
      await nextTick()

      // When late-rendered spans only reference paths already cached by header sync, zero extra network requests run.
      const cachedOnlyRoutePath = '/posts/late-cached-only'
      routePath.value = cachedOnlyRoutePath
      const cachedOnlyFetchStart = fetchCalls.length
      const cachedOnlyMetaContainer = document.createElement('div')
      document.body.append(cachedOnlyMetaContainer)
      containers.push(cachedOnlyMetaContainer)
      const cachedOnlyMetaApp = createApp(YunWalineMeta)
      cachedOnlyMetaApp.use(i18n)
      cachedOnlyMetaApp.mount(cachedOnlyMetaContainer)
      apps.push(cachedOnlyMetaApp)

      await vi.waitFor(() => expect(fetchCalls.length - cachedOnlyFetchStart).toBe(2))
      const cachedOnlyBatch = fetchCalls.slice(cachedOnlyFetchStart)
      cachedOnlyBatch.find(c => c.init?.method === 'POST')!.resolve(new Response(JSON.stringify({ data: [{ time: 91 }] }), { status: 200 }))
      cachedOnlyBatch.find(c => !c.init?.method && c.url.includes('/api/comment?type=count'))!.resolve(new Response(JSON.stringify({ data: [14] }), { status: 200 }))

      await expect(waitForActiveWalinePageviewSync('https://waline.example', cachedOnlyRoutePath)).resolves.toBe('ok')
      await expect(waitForActiveWalineCommentSync('https://waline.example', cachedOnlyRoutePath)).resolves.toBe('ok')

      const latePrimaryOnlyContainer = document.createElement('div')
      const latePrimaryPvOnly = document.createElement('span')
      latePrimaryPvOnly.className = 'waline-pageview-count'
      latePrimaryPvOnly.dataset.path = cachedOnlyRoutePath
      const latePrimaryCmOnly = document.createElement('span')
      latePrimaryCmOnly.className = 'waline-comment-count'
      latePrimaryCmOnly.dataset.path = cachedOnlyRoutePath
      latePrimaryOnlyContainer.append(latePrimaryPvOnly, latePrimaryCmOnly)
      document.body.append(latePrimaryOnlyContainer)
      containers.push(latePrimaryOnlyContainer)

      mocks.pageviewCount.mockClear()
      mocks.commentCount.mockClear()
      const cachedOnlyClientContainer = document.createElement('div')
      document.body.append(cachedOnlyClientContainer)
      containers.push(cachedOnlyClientContainer)
      const cachedOnlyClientApp = createApp({
        render: () => h(WalineClient, { options: walineOptions as any }),
      })
      cachedOnlyClientApp.use(i18n)
      cachedOnlyClientApp.mount(cachedOnlyClientContainer)
      apps.push(cachedOnlyClientApp)

      await vi.waitFor(() => expect(latePrimaryPvOnly.textContent).toBe('91'))
      expect(latePrimaryCmOnly.textContent).toBe('14')
      expect(mocks.pageviewCount).not.toHaveBeenCalled()
      expect(mocks.commentCount).not.toHaveBeenCalled()

      cachedOnlyMetaApp.unmount()
      cachedOnlyClientApp.unmount()
      cachedOnlyMetaContainer.remove()
      latePrimaryOnlyContainer.remove()
      cachedOnlyClientContainer.remove()
      await nextTick()

      // 11. MUST_FIX 1 (Round 8): Toggling `pageview` off and back on within the same visit (after both ok and failed POSTs)
      //     retains visit ownership and never fires a duplicate POST, while route change clears the claim cleanly.
      const toggleOkRoutePath = '/posts/toggle-ok'
      routePath.value = toggleOkRoutePath
      const toggleOkFetchStart = fetchCalls.length
      const toggleMetaContainer = document.createElement('div')
      document.body.append(toggleMetaContainer)
      containers.push(toggleMetaContainer)
      const toggleMetaApp = createApp(YunWalineMeta)
      toggleMetaApp.use(i18n)
      toggleMetaApp.mount(toggleMetaContainer)
      apps.push(toggleMetaApp)

      await vi.waitFor(() => expect(fetchCalls.length - toggleOkFetchStart).toBe(2))
      fetchCalls.slice(toggleOkFetchStart).find(c => c.init?.method === 'POST')!.resolve(
        new Response(JSON.stringify({ data: [{ time: 31 }] }), { status: 200 }),
      )
      fetchCalls.slice(toggleOkFetchStart).find(c => !c.init?.method && c.url.includes('/api/comment?type=count'))!.resolve(
        new Response(JSON.stringify({ data: [4] }), { status: 200 }),
      )
      await expect(waitForActiveWalinePageviewSync('https://waline.example', toggleOkRoutePath)).resolves.toBe('ok')

      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, pageview: false } } } }
      await nextTick()
      await nextTick()
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, pageview: true } } } }
      await nextTick()
      await nextTick()
      expect(fetchCalls.slice(toggleOkFetchStart).filter(c => c.init?.method === 'POST')).toHaveLength(1)
      await vi.waitFor(() => expect(toggleMetaContainer.querySelector('.waline-pageview-count')?.textContent).toBe('31'))

      // Same invariant after a failed POST: toggling `pageview` off then back on retains `'failed'` and never sends a second POST.
      const toggleFailRoutePath = '/posts/toggle-fail'
      const toggleFailFetchStart = fetchCalls.length
      routePath.value = toggleFailRoutePath
      await vi.waitFor(() => expect(fetchCalls.length - toggleFailFetchStart).toBe(2))
      // Previous visit `/posts/toggle-ok` released on navigation.
      await expect(waitForActiveWalinePageviewSync('https://waline.example', toggleOkRoutePath)).resolves.toBe('none')

      fetchCalls.slice(toggleFailFetchStart).find(c => c.init?.method === 'POST')!.reject(new TypeError('Lost POST response'))
      fetchCalls.slice(toggleFailFetchStart).find(c => !c.init?.method && c.url.includes('/api/comment?type=count'))!.resolve(
        new Response(JSON.stringify({ data: [2] }), { status: 200 }),
      )
      await expect(waitForActiveWalinePageviewSync('https://waline.example', toggleFailRoutePath)).resolves.toBe('failed')

      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, pageview: false } } } }
      await nextTick()
      await nextTick()
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, pageview: true } } } }
      await nextTick()
      await nextTick()
      expect(fetchCalls.slice(toggleFailFetchStart).filter(c => c.init?.method === 'POST')).toHaveLength(1)
      await expect(waitForActiveWalinePageviewSync('https://waline.example', toggleFailRoutePath)).resolves.toBe('failed')

      toggleMetaApp.unmount()
      toggleMetaContainer.remove()
      await nextTick()
      await expect(waitForActiveWalinePageviewSync('https://waline.example', toggleFailRoutePath)).resolves.toBe('none')

      // 12. SHOULD_FIX 1 (Round 8): Selector change while primary POST is still pending paints the new selector on settlement.
      const selectorChangePath = '/posts/selector-inflight'
      routePath.value = selectorChangePath
      const selectorDomContainer = document.createElement('div')
      const pvOldSpan = document.createElement('span')
      pvOldSpan.className = 'pv-old'
      const pvNewSpan = document.createElement('span')
      pvNewSpan.className = 'pv-new'
      selectorDomContainer.append(pvOldSpan, pvNewSpan)
      document.body.append(selectorDomContainer)
      containers.push(selectorDomContainer)

      const selFetchStart = fetchCalls.length
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, pageview: '.pv-old', comment: false } } } }
      const selMetaContainer = document.createElement('div')
      document.body.append(selMetaContainer)
      containers.push(selMetaContainer)
      const selMetaApp = createApp(YunWalineMeta)
      selMetaApp.use(i18n)
      selMetaApp.mount(selMetaContainer)
      apps.push(selMetaApp)

      await vi.waitFor(() => expect(fetchCalls.length - selFetchStart).toBe(1))
      // Update selector while POST is still in-flight.
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, pageview: '.pv-new', comment: false } } } }
      await nextTick()
      await nextTick()
      expect(fetchCalls.length - selFetchStart).toBe(1)

      fetchCalls[selFetchStart].resolve(new Response(JSON.stringify({ data: [{ time: 66 }] }), { status: 200 }))
      await vi.waitFor(() => expect(pvNewSpan.textContent).toBe('66'))

      selMetaApp.unmount()
      selMetaContainer.remove()
      selectorDomContainer.remove()
      await nextTick()

      // 13. SHOULD_FIX 2 (Round 8): WalineClient immediately paints cached primary counts even while a secondary read is stalled.
      const stalledSecRoutePath = '/posts/stalled-secondary'
      routePath.value = stalledSecRoutePath
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, comment: false } } } }

      const stalledSecSpan = document.createElement('span')
      stalledSecSpan.className = 'waline-pageview-count'
      stalledSecSpan.dataset.path = '/posts/stalled-other'
      document.body.append(stalledSecSpan)
      containers.push(stalledSecSpan)

      const stalledFetchStart = fetchCalls.length
      const stalledMetaContainer = document.createElement('div')
      document.body.append(stalledMetaContainer)
      containers.push(stalledMetaContainer)
      const stalledMetaApp = createApp(YunWalineMeta)
      stalledMetaApp.use(i18n)
      stalledMetaApp.mount(stalledMetaContainer)
      apps.push(stalledMetaApp)

      await vi.waitFor(() => expect(fetchCalls.length - stalledFetchStart).toBe(2))
      const stalledBatch = fetchCalls.slice(stalledFetchStart)
      const stalledPrimaryPost = stalledBatch.find(c => c.init?.method === 'POST')!
      const stalledSecGet = stalledBatch.find(c => !c.init?.method && c.url.includes('/api/article?path='))!

      // Primary POST settles with `42`, while secondary GET stays intentionally unresolved (stalled).
      stalledPrimaryPost.resolve(new Response(JSON.stringify({ data: [{ time: 42 }] }), { status: 200 }))
      await vi.waitFor(() => expect(stalledMetaContainer.querySelector('.waline-pageview-count')?.textContent).toBe('42'))

      const latePrimaryDuringStall = document.createElement('span')
      latePrimaryDuringStall.className = 'waline-pageview-count'
      latePrimaryDuringStall.dataset.path = stalledSecRoutePath
      document.body.append(latePrimaryDuringStall)
      containers.push(latePrimaryDuringStall)

      mocks.pageviewCount.mockClear()
      mocks.commentCount.mockClear()
      const stalledClientContainer = document.createElement('div')
      document.body.append(stalledClientContainer)
      containers.push(stalledClientContainer)
      const stalledClientApp = createApp({
        render: () => h(WalineClient, { options: { ...walineOptions, comment: false } as any }),
      })
      stalledClientApp.use(i18n)
      stalledClientApp.mount(stalledClientContainer)
      apps.push(stalledClientApp)

      await vi.waitFor(() => expect(latePrimaryDuringStall.textContent).toBe('42'))
      expect(mocks.pageviewCount).not.toHaveBeenCalled()

      // Resolve stalled secondary GET with empty error/503 -> fallback triggers read-only `update: false`.
      stalledSecGet.resolve(new Response('Gateway Timeout', { status: 504 }))
      await vi.waitFor(() => expect(mocks.pageviewCount).toHaveBeenCalledTimes(1))
      expect(mocks.pageviewCount).toHaveBeenCalledWith(expect.objectContaining({
        path: stalledSecRoutePath,
        update: false,
      }))

      stalledMetaApp.unmount()
      stalledClientApp.unmount()
      stalledMetaContainer.remove()
      stalledSecSpan.remove()
      latePrimaryDuringStall.remove()
      stalledClientContainer.remove()
      await nextTick()

      // 14. MUST_FIX 1 (Round 9): Navigating between routes that share a fixed custom `options.path` on a reused header
      //     starts a fresh pageview visit POST per route, while toggling `pageview` off & on within one route preserves its claim.
      const sharedVisitOptions = { ...walineOptions, comment: false, path: '/shared' }
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: sharedVisitOptions } } }
      routePath.value = '/posts/five'
      const sharedStart = fetchCalls.length
      const sharedMetaContainer = document.createElement('div')
      document.body.append(sharedMetaContainer)
      containers.push(sharedMetaContainer)
      const sharedMetaApp = createApp(YunWalineMeta)
      sharedMetaApp.use(i18n)
      sharedMetaApp.mount(sharedMetaContainer)
      apps.push(sharedMetaApp)

      await vi.waitFor(() => expect(fetchCalls.length - sharedStart).toBe(1))
      expect(JSON.parse(String(fetchCalls[sharedStart].init?.body))).toMatchObject({ path: '/shared', action: 'inc' })
      fetchCalls[sharedStart].resolve(new Response(JSON.stringify({ data: [{ time: 10 }] }), { status: 200 }))
      await expect(waitForActiveWalinePageviewSync('https://waline.example', '/shared', undefined, undefined, '/posts/five')).resolves.toBe('ok')

      // Navigating `/posts/five` -> `/posts/six` MUST fire a second POST even though `options.path` remains `/shared`.
      routePath.value = '/posts/six'
      await vi.waitFor(() => expect(fetchCalls.length - sharedStart).toBe(2))
      expect(JSON.parse(String(fetchCalls[sharedStart + 1].init?.body))).toMatchObject({ path: '/shared', action: 'inc' })
      fetchCalls[sharedStart + 1].resolve(new Response(JSON.stringify({ data: [{ time: 11 }] }), { status: 200 }))
      await expect(waitForActiveWalinePageviewSync('https://waline.example', '/shared', undefined, undefined, '/posts/six')).resolves.toBe('ok')
      await expect(waitForActiveWalinePageviewSync('https://waline.example', '/shared', undefined, undefined, '/posts/five')).resolves.toBe('none')

      // Toggling `pageview` off & on while staying on `/posts/six` sends 0 extra POSTs.
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...sharedVisitOptions, pageview: false } } } }
      await nextTick()
      await nextTick()
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: sharedVisitOptions } } }
      await nextTick()
      await nextTick()
      expect(fetchCalls.length - sharedStart).toBe(2)

      sharedMetaApp.unmount()
      sharedMetaContainer.remove()
      await nextTick()

      // 15. MUST_FIX 3 (Round 9): Updating `WalineClient` options while waiting on a pending/stalled sync
      //     detaches the old selector immediately, runs fallback only against the new selector, and cancels if disabled.
      const switchPath = '/posts/client-switch'
      routePath.value = switchPath
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, comment: false } } } }

      const switchDomContainer = document.createElement('div')
      const pvStale = document.createElement('span')
      pvStale.className = 'pv-stale'
      pvStale.dataset.path = switchPath
      const pvFresh = document.createElement('span')
      pvFresh.className = 'pv-fresh'
      pvFresh.dataset.path = switchPath
      const pvSecTarget = document.createElement('span')
      pvSecTarget.className = 'pv-fresh'
      pvSecTarget.dataset.path = '/posts/client-switch-sec'
      switchDomContainer.append(pvStale, pvFresh, pvSecTarget)
      document.body.append(switchDomContainer)
      containers.push(switchDomContainer)

      const switchFetchStart = fetchCalls.length
      const switchMetaContainer = document.createElement('div')
      document.body.append(switchMetaContainer)
      containers.push(switchMetaContainer)
      const switchMetaApp = createApp(YunWalineMeta)
      switchMetaApp.use(i18n)
      switchMetaApp.mount(switchMetaContainer)
      apps.push(switchMetaApp)

      await vi.waitFor(() => expect(fetchCalls.length - switchFetchStart).toBe(1))
      const switchPendingPost = fetchCalls[switchFetchStart]

      mocks.pageviewCount.mockClear()
      mocks.pageviewAbort.mockClear()
      const clientOptsRef = ref<Record<string, any>>({
        serverURL: 'https://waline.example',
        pageview: '.pv-stale',
        comment: false,
      })
      const switchClientContainer = document.createElement('div')
      document.body.append(switchClientContainer)
      containers.push(switchClientContainer)
      const switchClientApp = createApp({
        render: () => h(WalineClient, { options: clientOptsRef.value as any }),
      })
      switchClientApp.use(i18n)
      switchClientApp.mount(switchClientContainer)
      apps.push(switchClientApp)
      await nextTick()
      await nextTick()

      // Switch selector from `.pv-stale` to `.pv-fresh` BEFORE the pending POST settles.
      clientOptsRef.value = {
        serverURL: 'https://waline.example',
        pageview: '.pv-fresh',
        comment: false,
      }
      await nextTick()
      await nextTick()

      switchPendingPost.resolve(new Response(JSON.stringify({ data: [{ time: 77 }] }), { status: 200 }))
      await vi.waitFor(() => expect(pvFresh.textContent).toBe('77'))
      expect(pvStale.textContent).toBe('')
      expect(mocks.pageviewCount).toHaveBeenCalledTimes(1)
      expect(mocks.pageviewCount).toHaveBeenCalledWith(expect.objectContaining({
        path: switchPath,
        selector: '.pv-fresh',
        update: false,
      }))

      // Next, test disabling `pageview` mid-wait cancels pending subscription cleanly without calling fallback.
      const cancelPath = '/posts/client-cancel-stalled'
      const cancelSec = document.createElement('span')
      cancelSec.className = 'waline-pageview-count'
      cancelSec.dataset.path = '/posts/cancel-other'
      switchDomContainer.append(cancelSec)

      const cancelFetchStart = fetchCalls.length
      routePath.value = cancelPath
      await vi.waitFor(() => expect(fetchCalls.length - cancelFetchStart).toBe(2))
      await nextTick()
      await nextTick()

      mocks.pageviewCount.mockClear()
      clientOptsRef.value = {
        serverURL: 'https://waline.example',
        pageview: false,
        comment: false,
      }
      await nextTick()
      await nextTick()

      const cancelBatch = fetchCalls.slice(cancelFetchStart)
      cancelBatch.find(c => c.init?.method === 'POST')!.resolve(new Response(JSON.stringify({ data: [{ time: 88 }] }), { status: 200 }))
      cancelBatch.find(c => !c.init?.method)!.resolve(new Response('Service Unavailable', { status: 503 }))
      await expect(waitForActiveWalinePageviewSync('https://waline.example', cancelPath)).resolves.toBe('partial')
      await nextTick()
      expect(mocks.pageviewCount).not.toHaveBeenCalled()

      switchMetaApp.unmount()
      switchClientApp.unmount()
      switchMetaContainer.remove()
      switchDomContainer.remove()
      switchClientContainer.remove()
      await nextTick()

      // 16. MUST_FIX 2 (Round 10): Standalone WalineClient (without YunWalineMeta) uses the shared visit claim
      //     so switching selectors mid-flight or toggling pageview on the same visit never double-POSTs or writes stale spans.
      const standalonePath = '/posts/standalone-visit'
      routePath.value = standalonePath
      const standaloneDom = document.createElement('div')
      const saOldSpan = document.createElement('span')
      saOldSpan.className = 'standalone-a'
      saOldSpan.dataset.path = standalonePath
      const saNewSpan = document.createElement('span')
      saNewSpan.className = 'standalone-b'
      saNewSpan.dataset.path = standalonePath
      standaloneDom.append(saOldSpan, saNewSpan)
      document.body.append(standaloneDom)
      containers.push(standaloneDom)

      const saFetchStart = fetchCalls.length
      mocks.pageviewCount.mockClear()
      const saOpts = ref<Record<string, any>>({
        serverURL: 'https://waline.example',
        pageview: '.standalone-a',
        comment: false,
      })
      const saContainer = document.createElement('div')
      document.body.append(saContainer)
      containers.push(saContainer)
      const saApp = createApp({
        render: () => h(WalineClient, { options: saOpts.value as any }),
      })
      saApp.use(i18n)
      saApp.mount(saContainer)
      apps.push(saApp)

      await vi.waitFor(() => expect(fetchCalls.length - saFetchStart).toBe(1))
      const saPost = fetchCalls[saFetchStart]
      expect(saPost.init?.method).toBe('POST')
      expect(mocks.pageviewCount).not.toHaveBeenCalled()

      // Change selector while POST #1 is still pending.
      saOpts.value = {
        serverURL: 'https://waline.example',
        pageview: '.standalone-b',
        comment: false,
      }
      await nextTick()
      await nextTick()
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(fetchCalls.length - saFetchStart).toBe(1)

      saPost.resolve(new Response(JSON.stringify({ data: [{ time: 33 }] }), { status: 200 }))
      await vi.waitFor(() => expect(saNewSpan.textContent).toBe('33'))
      expect(saOldSpan.textContent).toBe('')
      expect(mocks.pageviewCount).not.toHaveBeenCalled()

      // Toggling pageview off & back on during the same visit must not send a second POST.
      saOpts.value = {
        serverURL: 'https://waline.example',
        pageview: false,
        comment: false,
      }
      await nextTick()
      await nextTick()
      saOpts.value = {
        serverURL: 'https://waline.example',
        pageview: '.standalone-b',
        comment: false,
      }
      await nextTick()
      await nextTick()
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(fetchCalls.length - saFetchStart).toBe(1)

      saApp.unmount()
      saContainer.remove()
      standaloneDom.remove()
      await nextTick()

      // 17. SHOULD_FIX 1 (Round 10): Route navigation between pages sharing a fixed custom `options.path`
      //     with BOTH YunWalineMeta and WalineClient mounted aborts the previous wait cleanly and does not trigger fallback on retained spans.
      const fixedSharedOptions = { ...walineOptions, comment: false, path: '/shared-nav' }
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: fixedSharedOptions } } }
      routePath.value = '/posts/nav-a'

      const navSpansContainer = document.createElement('div')
      const navSpan = document.createElement('span')
      navSpan.className = 'waline-pageview-count'
      navSpan.dataset.path = '/shared-nav'
      navSpansContainer.append(navSpan)
      document.body.append(navSpansContainer)
      containers.push(navSpansContainer)

      const navFetchStart = fetchCalls.length
      mocks.pageviewCount.mockClear()
      const navMetaContainer = document.createElement('div')
      const navClientContainer = document.createElement('div')
      document.body.append(navMetaContainer, navClientContainer)
      containers.push(navMetaContainer, navClientContainer)

      const navMetaApp = createApp(YunWalineMeta)
      navMetaApp.use(i18n)
      navMetaApp.mount(navMetaContainer)
      apps.push(navMetaApp)

      const navClientApp = createApp({
        render: () => h(WalineClient, { options: fixedSharedOptions as any }),
      })
      navClientApp.use(i18n)
      navClientApp.mount(navClientContainer)
      apps.push(navClientApp)

      await vi.waitFor(() => expect(fetchCalls.length - navFetchStart).toBe(1))
      const navPostA = fetchCalls[navFetchStart]
      expect(navPostA.init?.signal?.aborted).toBe(false)

      // Navigate `/posts/nav-a` -> `/posts/nav-b` while POST A is still pending.
      routePath.value = '/posts/nav-b'
      await vi.waitFor(() => expect(fetchCalls.length - navFetchStart).toBe(2))
      expect(navPostA.init?.signal?.aborted).toBe(true)
      await Promise.resolve()
      await nextTick()
      expect(mocks.pageviewCount).not.toHaveBeenCalled()

      const navPostB = fetchCalls[navFetchStart + 1]
      navPostB.resolve(new Response(JSON.stringify({ data: [{ time: 66 }] }), { status: 200 }))
      await vi.waitFor(() => expect(navMetaContainer.querySelector('.waline-pageview-count')?.textContent).toBe('66'))
      expect(navSpan.textContent).toBe('66')
      expect(mocks.pageviewCount).not.toHaveBeenCalled()

      navMetaApp.unmount()
      navClientApp.unmount()
      navMetaContainer.remove()
      navClientContainer.remove()
      navSpansContainer.remove()
      await nextTick()

      // 18. MUST_FIX 2 (Round 11): WalineClient joining an existing pageview sync retains visit ownership across original-owner unmount
      //     so subsequent selector changes neither double-POST nor drop the in-flight claim until WalineClient itself unmounts.
      const hoPath = '/posts/ownership-handoff'
      routePath.value = hoPath
      runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, comment: false } } } }

      const hoDom = document.createElement('div')
      const hoSpanA = document.createElement('span')
      hoSpanA.className = 'ho-a'
      hoSpanA.dataset.path = hoPath
      const hoSpanB = document.createElement('span')
      hoSpanB.className = 'ho-b'
      hoSpanB.dataset.path = hoPath
      hoDom.append(hoSpanA, hoSpanB)
      document.body.append(hoDom)
      containers.push(hoDom)

      const hoFetchStart = fetchCalls.length
      const hoMetaContainer = document.createElement('div')
      const hoClientContainer = document.createElement('div')
      document.body.append(hoMetaContainer, hoClientContainer)
      containers.push(hoMetaContainer, hoClientContainer)

      const hoMetaApp = createApp(YunWalineMeta)
      hoMetaApp.use(i18n)
      hoMetaApp.mount(hoMetaContainer)
      apps.push(hoMetaApp)

      const hoClientOpts = ref<Record<string, any>>({
        serverURL: 'https://waline.example',
        pageview: '.ho-a',
        comment: false,
      })
      const hoClientApp = createApp({
        render: () => h(WalineClient, { options: hoClientOpts.value as any }),
      })
      hoClientApp.use(i18n)
      hoClientApp.mount(hoClientContainer)
      apps.push(hoClientApp)

      await vi.waitFor(() => expect(fetchCalls.length - hoFetchStart).toBe(1))
      await nextTick()
      await nextTick()

      // Unmount the original header owner while POST #1 is still pending and WalineClient stays on the route.
      hoMetaApp.unmount()
      hoMetaContainer.remove()
      await nextTick()

      const hoPost = fetchCalls[hoFetchStart]
      expect(hoPost.init?.signal?.aborted).toBe(false)

      // Selector change on the surviving client must reuse the retained visit claim without issuing a second POST.
      hoClientOpts.value = {
        serverURL: 'https://waline.example',
        pageview: '.ho-b',
        comment: false,
      }
      await nextTick()
      await nextTick()
      expect(fetchCalls.length - hoFetchStart).toBe(1)

      hoPost.resolve(new Response(JSON.stringify({ data: [{ time: 91 }] }), { status: 200 }))
      await vi.waitFor(() => expect(hoSpanB.textContent).toBe('91'))
      expect(hoSpanA.textContent).toBe('')
      expect(fetchCalls.length - hoFetchStart).toBe(1)

      // Unmounting the final client releases the visit claim cleanly.
      hoClientApp.unmount()
      hoClientContainer.remove()
      hoDom.remove()
      await expect(waitForActiveWalinePageviewSync('https://waline.example', hoPath)).resolves.toBe('none')

      // 19. MUST_FIX 5 (Round 12): Switching owner from YunWalineMeta to WalineClient in the same Vue update
      //     (both while POST #1 is in flight and after POST #1 settles) retains the visit claim and never sends a second POST.
      for (const settleBeforeSwitch of [false, true]) {
        const sameUpdatePath = settleBeforeSwitch ? '/posts/same-update-settled' : '/posts/same-update-inflight'
        routePath.value = sameUpdatePath
        runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, comment: false } } } }

        const suSpan = document.createElement('span')
        suSpan.className = 'waline-pageview-count'
        suSpan.dataset.path = sameUpdatePath
        document.body.append(suSpan)
        containers.push(suSpan)

        const suFetchStart = fetchCalls.length
        const showHeader = ref(true)
        const suContainer = document.createElement('div')
        document.body.append(suContainer)
        containers.push(suContainer)

        const suApp = createApp({
          render: () => showHeader.value
            ? h(YunWalineMeta)
            : h(WalineClient, { options: { ...walineOptions, comment: false } as any }),
        })
        suApp.use(i18n)
        suApp.mount(suContainer)
        apps.push(suApp)

        await vi.waitFor(() => expect(fetchCalls.length - suFetchStart).toBe(1))
        const suPost = fetchCalls[suFetchStart]

        if (settleBeforeSwitch) {
          suPost.resolve(new Response(JSON.stringify({ data: [{ time: 105 }] }), { status: 200 }))
          await vi.waitFor(() => expect(suSpan.textContent).toBe('105'))
        }

        // Flip YunWalineMeta -> WalineClient in a single Vue update.
        showHeader.value = false
        await nextTick()
        await nextTick()
        await Promise.resolve()

        expect(suPost.init?.signal?.aborted).toBe(false)
        expect(fetchCalls.length - suFetchStart).toBe(1)

        if (!settleBeforeSwitch) {
          suPost.resolve(new Response(JSON.stringify({ data: [{ time: 104 }] }), { status: 200 }))
          await vi.waitFor(() => expect(suSpan.textContent).toBe('104'))
        }
        else {
          expect(suSpan.textContent).toBe('105')
        }
        expect(fetchCalls.length - suFetchStart).toBe(1)

        suApp.unmount()
        suContainer.remove()
        suSpan.remove()
        await Promise.resolve()
        await expect(waitForActiveWalinePageviewSync('https://waline.example', sameUpdatePath)).resolves.toBe('none')
      }

      // 20. MUST_FIX 3 (Round 13): Swapping from YunWalineMeta to the public async YunWaline wrapper in the same Vue update
      //     (for both pending and settled POST #1) retains visit ownership across the async component boundary and sends only 1 POST.
      const YunWalinePublic = (await YunWalinePublicPromise).default
      for (const settleBeforeAsyncSwitch of [false, true]) {
        const asyncPath = settleBeforeAsyncSwitch ? '/posts/async-handoff-settled' : '/posts/async-handoff-inflight'
        routePath.value = asyncPath
        runtimeConfigRef.value = { addons: { 'valaxy-addon-waline': { options: { ...walineOptions, comment: false } } } }

        const asyncSpan = document.createElement('span')
        asyncSpan.className = 'waline-pageview-count'
        asyncSpan.dataset.path = asyncPath
        document.body.append(asyncSpan)
        containers.push(asyncSpan)

        const asyncFetchStart = fetchCalls.length
        const showMetaHeader = ref(true)
        const asyncContainer = document.createElement('div')
        document.body.append(asyncContainer)
        containers.push(asyncContainer)

        const asyncApp = createApp({
          render: () => showMetaHeader.value ? h(YunWalineMeta) : h(YunWalinePublic),
        })
        asyncApp.use(i18n)
        asyncApp.component('WalineClient', WalineClient)
        asyncApp.mount(asyncContainer)
        apps.push(asyncApp)

        await vi.waitFor(() => expect(fetchCalls.length - asyncFetchStart).toBe(1))
        const asyncPost = fetchCalls[asyncFetchStart]

        if (settleBeforeAsyncSwitch) {
          asyncPost.resolve(new Response(JSON.stringify({ data: [{ time: 205 }] }), { status: 200 }))
          await vi.waitFor(() => expect(asyncSpan.textContent).toBe('205'))
        }

        // Flip YunWalineMeta -> public async YunWaline in one Vue update, then wait several event-loop turns.
        showMetaHeader.value = false
        await new Promise(resolve => setTimeout(resolve, 20))
        await nextTick()
        await nextTick()

        expect(asyncPost.init?.signal?.aborted).toBe(false)
        expect(fetchCalls.length - asyncFetchStart).toBe(1)

        if (!settleBeforeAsyncSwitch) {
          asyncPost.resolve(new Response(JSON.stringify({ data: [{ time: 204 }] }), { status: 200 }))
          await vi.waitFor(() => expect(asyncSpan.textContent).toBe('204'))
        }
        else {
          expect(asyncSpan.textContent).toBe('205')
        }
        expect(fetchCalls.length - asyncFetchStart).toBe(1)

        asyncApp.unmount()
        asyncContainer.remove()
        asyncSpan.remove()
        await Promise.resolve()
        await expect(waitForActiveWalinePageviewSync('https://waline.example', asyncPath)).resolves.toBe('none')
      }

      // 21. MUST_FIX 3 (Round 14): Switching comment providers (waline -> twikoo -> waline) in YunComment on a page without a metadata header
      //     retains the Waline visit claim and sends only 1 pageview POST total.
      const YunComment = (await YunCommentPromise).default
      for (const settleBeforeProviderSwitch of [false, true]) {
        const providerPath = settleBeforeProviderSwitch ? '/posts/provider-switch-settled' : '/posts/provider-switch-inflight'
        routePath.value = providerPath
        mocks.siteConfig.value = { statistics: { enable: false }, comment: { enable: true, lazy: false } }
        mocks.frontmatter.value = {}
        runtimeConfigRef.value = {
          addons: {
            'valaxy-addon-waline': { options: { ...walineOptions, comment: false } },
            'valaxy-addon-twikoo': { options: {} },
          },
        }

        const psFetchStart = fetchCalls.length
        const psContainer = document.createElement('div')
        document.body.append(psContainer)
        containers.push(psContainer)

        const psApp = createApp(YunComment)
        psApp.use(i18n)
        psApp.component('YunCard', YunCardStub)
        psApp.component('ClientOnly', ClientOnly)
        psApp.component('YunSelect', defineComponent({
          name: 'YunSelect',
          props: { modelValue: String, options: Array },
          emits: ['update:modelValue'],
          setup(selectProps, { emit }) {
            return () => h('button', {
              class: 'yun-select-switch',
              onClick: () => emit('update:modelValue', selectProps.modelValue === 'waline' ? 'twikoo' : 'waline'),
            }, selectProps.modelValue)
          },
        }))
        psApp.component('YunWaline', YunWalinePublic)
        psApp.component('WalineClient', WalineClient)
        psApp.component('YunTwikoo', defineComponent({
          name: 'YunTwikoo',
          setup() {
            return () => h('div', { class: 'yun-twikoo-stub' }, 'Twikoo')
          },
        }))
        psApp.component('YunArtalk', defineComponent({ name: 'YunArtalk', setup: () => () => null }))
        psApp.mount(psContainer)
        apps.push(psApp)

        await vi.waitFor(() => expect(fetchCalls.length - psFetchStart).toBe(1))
        const psPost = fetchCalls[psFetchStart]

        if (settleBeforeProviderSwitch) {
          psPost.resolve(new Response(JSON.stringify({ data: [{ time: 305 }] }), { status: 200 }))
          await expect(waitForActiveWalinePageviewSync('https://waline.example', providerPath)).resolves.toBe('ok')
        }

        // Switch waline -> twikoo
        ;(psContainer.querySelector('.yun-select-switch') as HTMLButtonElement).click()
        await vi.waitFor(() => expect(psContainer.querySelector('.yun-twikoo-stub')).toBeTruthy())
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(psPost.init?.signal?.aborted).toBe(false)
        expect(fetchCalls.length - psFetchStart).toBe(1)

        // Switch twikoo -> waline
        ;(psContainer.querySelector('.yun-select-switch') as HTMLButtonElement).click()
        await new Promise(resolve => setTimeout(resolve, 20))
        await nextTick()
        await nextTick()
        expect(fetchCalls.length - psFetchStart).toBe(1)

        if (!settleBeforeProviderSwitch) {
          psPost.resolve(new Response(JSON.stringify({ data: [{ time: 304 }] }), { status: 200 }))
          await expect(waitForActiveWalinePageviewSync('https://waline.example', providerPath)).resolves.toBe('ok')
        }
        expect(fetchCalls.length - psFetchStart).toBe(1)

        psApp.unmount()
        psContainer.remove()
        await Promise.resolve()
        await expect(waitForActiveWalinePageviewSync('https://waline.example', providerPath)).resolves.toBe('none')
      }

      // MUST_FIX 2 (Round 15):
      // (a) Toggling `waline.pageview` off and back on while switched onto Twikoo retains the visit claim until route exit.
      const togglePath = '/projects'
      routePath.value = togglePath
      mocks.siteConfig.value = { statistics: { enable: false }, comment: { enable: true, lazy: false } }
      mocks.frontmatter.value = {}
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { ...walineOptions, comment: false } },
          'valaxy-addon-twikoo': { options: {} },
        },
      }
      const toggleFetchStart = fetchCalls.length
      const toggleContainer = document.createElement('div')
      document.body.append(toggleContainer)
      containers.push(toggleContainer)

      const makeProviderSwitcherApp = (walineComp: any) => {
        const app = createApp(YunComment)
        app.use(i18n)
        app.component('YunCard', YunCardStub)
        app.component('ClientOnly', ClientOnly)
        app.component('YunSelect', defineComponent({
          name: 'YunSelect',
          props: { modelValue: String, options: Array },
          emits: ['update:modelValue'],
          setup(selectProps, { emit }) {
            return () => h('button', {
              class: 'yun-select-switch',
              onClick: () => emit('update:modelValue', selectProps.modelValue === 'waline' ? 'twikoo' : 'waline'),
            }, selectProps.modelValue)
          },
        }))
        app.component('YunWaline', walineComp)
        app.component('WalineClient', WalineClient)
        app.component('YunTwikoo', defineComponent({
          name: 'YunTwikoo',
          setup() {
            return () => h('div', { class: 'yun-twikoo-stub' }, 'Twikoo')
          },
        }))
        app.component('YunArtalk', defineComponent({ name: 'YunArtalk', setup: () => () => null }))
        return app
      }

      const toggleApp = makeProviderSwitcherApp(YunWalinePublic)
      toggleApp.mount(toggleContainer)
      apps.push(toggleApp)

      await vi.waitFor(() => expect(fetchCalls.length - toggleFetchStart).toBe(1))
      const togglePost = fetchCalls[toggleFetchStart]
      togglePost.resolve(new Response(JSON.stringify({ data: [{ time: 401 }] }), { status: 200 }))
      await expect(waitForActiveWalinePageviewSync('https://waline.example', togglePath)).resolves.toBe('ok')

      ;(toggleContainer.querySelector('.yun-select-switch') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(toggleContainer.querySelector('.yun-twikoo-stub')).toBeTruthy())

      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { ...walineOptions, pageview: false, comment: false } },
          'valaxy-addon-twikoo': { options: {} },
        },
      }
      await nextTick()
      await new Promise(resolve => setTimeout(resolve, 10))
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { ...walineOptions, pageview: true, comment: false } },
          'valaxy-addon-twikoo': { options: {} },
        },
      }
      await nextTick()
      ;(toggleContainer.querySelector('.yun-select-switch') as HTMLButtonElement).click()
      await new Promise(resolve => setTimeout(resolve, 20))
      await nextTick()
      await nextTick()
      expect(fetchCalls.length - toggleFetchStart).toBe(1)

      toggleApp.unmount()
      toggleContainer.remove()
      await Promise.resolve()
      await expect(waitForActiveWalinePageviewSync('https://waline.example', togglePath)).resolves.toBe('none')

      // (b) Custom site `YunWaline` override enabling pageviews independently of addon options also retains its visit until route exit.
      const overridePath = '/posts/override-waline-visit'
      routePath.value = overridePath
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { serverURL: 'https://addon-unused.example', pageview: false, comment: false } },
          'valaxy-addon-twikoo': { options: {} },
        },
      }
      const SiteCustomYunWaline = defineComponent({
        name: 'YunWaline',
        setup() {
          return () => h(WalineClient, {
            options: { serverURL: 'https://site-override.example', pageview: true, comment: false } as any,
          })
        },
      })
      const overrideFetchStart = fetchCalls.length
      const overrideContainer = document.createElement('div')
      document.body.append(overrideContainer)
      containers.push(overrideContainer)
      const overrideApp = makeProviderSwitcherApp(SiteCustomYunWaline)
      overrideApp.mount(overrideContainer)
      apps.push(overrideApp)

      await vi.waitFor(() => expect(fetchCalls.length - overrideFetchStart).toBe(1))
      const overridePost = fetchCalls[overrideFetchStart]
      expect(overridePost.url).toContain('https://site-override.example/api/article')
      overridePost.resolve(new Response(JSON.stringify({ data: [{ time: 501 }] }), { status: 200 }))
      await expect(waitForActiveWalinePageviewSync('https://site-override.example', overridePath)).resolves.toBe('ok')

      ;(overrideContainer.querySelector('.yun-select-switch') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(overrideContainer.querySelector('.yun-twikoo-stub')).toBeTruthy())
      await new Promise(resolve => setTimeout(resolve, 10))
      ;(overrideContainer.querySelector('.yun-select-switch') as HTMLButtonElement).click()
      await new Promise(resolve => setTimeout(resolve, 20))
      await nextTick()
      await nextTick()
      expect(fetchCalls.length - overrideFetchStart).toBe(1)

      // Navigating to another route releases the retained visit claim.
      routePath.value = '/posts/after-override'
      await nextTick()
      await nextTick()
      await Promise.resolve()
      await expect(waitForActiveWalinePageviewSync('https://site-override.example', overridePath)).resolves.toBe('none')

      overrideApp.unmount()
      overrideContainer.remove()

      // MUST_FIX 4 (Round 16): Toggling `lazyComment` false -> true unmounts Waline; clicking "Load comments"
      // on the same route must NOT send a second pageview POST.
      const lazyTogglePath = '/projects'
      routePath.value = lazyTogglePath
      mocks.frontmatter.value = {}
      mocks.siteConfig.value = { statistics: { enable: false }, comment: { enable: true, lazy: false } }
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { ...walineOptions, comment: false } },
        },
      }
      const lazyToggleStart = fetchCalls.length
      const lazyToggleContainer = document.createElement('div')
      document.body.append(lazyToggleContainer)
      containers.push(lazyToggleContainer)
      const lazyToggleApp = makeProviderSwitcherApp(YunWalinePublic)
      lazyToggleApp.mount(lazyToggleContainer)
      apps.push(lazyToggleApp)

      await vi.waitFor(() => expect(fetchCalls.length - lazyToggleStart).toBe(1))
      fetchCalls[lazyToggleStart].resolve(new Response(JSON.stringify({ data: [{ time: 601 }] }), { status: 200 }))
      await expect(waitForActiveWalinePageviewSync('https://waline.example', lazyTogglePath)).resolves.toBe('ok')

      mocks.frontmatter.value = { lazyComment: true }
      await vi.waitFor(() => expect(lazyToggleContainer.querySelector('.yun-comment-load-btn')).toBeTruthy())
      await new Promise(resolve => setTimeout(resolve, 10))
      ;(lazyToggleContainer.querySelector('.yun-comment-load-btn') as HTMLButtonElement).click()
      await new Promise(resolve => setTimeout(resolve, 20))
      await nextTick()
      await nextTick()
      expect(fetchCalls.length - lazyToggleStart).toBe(1)

      lazyToggleApp.unmount()
      lazyToggleContainer.remove()
      await Promise.resolve()
      await expect(waitForActiveWalinePageviewSync('https://waline.example', lazyTogglePath)).resolves.toBe('none')

      // MUST_FIX 5 (Round 16): Trailing slash mismatch between header (`https://counter.example`) and override (`https://counter.example/`)
      // still shares the same visit claim and sends only 1 pageview POST.
      const slashPath = '/posts/trailing-slash-endpoint'
      routePath.value = slashPath
      mocks.frontmatter.value = {}
      mocks.siteConfig.value = { statistics: { enable: false }, comment: { enable: true, lazy: false } }
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { serverURL: 'https://counter.example', pageview: true, comment: false } },
        },
      }
      const slashFetchStart = fetchCalls.length
      const slashContainer = document.createElement('div')
      document.body.append(slashContainer)
      containers.push(slashContainer)
      const slashApp = createApp({
        render: () => h('div', [
          h(YunWalineMeta),
          h(WalineClient, { options: { serverURL: 'https://counter.example/', pageview: true, comment: false } as any }),
        ]),
      })
      slashApp.use(i18n)
      slashApp.mount(slashContainer)
      apps.push(slashApp)

      await vi.waitFor(() => expect(fetchCalls.length - slashFetchStart).toBe(1))
      fetchCalls[slashFetchStart].resolve(new Response(JSON.stringify({ data: [{ time: 701 }] }), { status: 200 }))
      await expect(waitForActiveWalinePageviewSync('https://counter.example', slashPath)).resolves.toBe('ok')
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(fetchCalls.length - slashFetchStart).toBe(1)
      slashApp.unmount()
      slashContainer.remove()
      await Promise.resolve()

      // SHOULD_FIX 7 (Round 16): Standalone `WalineClient` recovers its counter via read-only `update: false`
      // lookup when its own initial POST settles unsuccessfully.
      const standaloneRecoverPath = '/posts/standalone-recover-503'
      routePath.value = standaloneRecoverPath
      const recoverDom = document.createElement('div')
      const recoverSpan = document.createElement('span')
      recoverSpan.className = 'standalone-recover-count'
      recoverSpan.dataset.path = standaloneRecoverPath
      recoverDom.append(recoverSpan)
      document.body.append(recoverDom)
      containers.push(recoverDom)

      const recoverFetchStart = fetchCalls.length
      mocks.pageviewCount.mockClear()
      const standaloneRecoverApp = createApp({
        render: () => h(WalineClient, {
          options: { serverURL: 'https://waline.example', pageview: '.standalone-recover-count', comment: false } as any,
        }),
      })
      standaloneRecoverApp.use(i18n)
      standaloneRecoverApp.mount(recoverDom)
      apps.push(standaloneRecoverApp)

      await vi.waitFor(() => expect(fetchCalls.length - recoverFetchStart).toBe(1))
      fetchCalls[recoverFetchStart].resolve(new Response('Service Unavailable', { status: 503 }))
      await vi.waitFor(() => expect(mocks.pageviewCount).toHaveBeenCalledTimes(1))
      expect(mocks.pageviewCount).toHaveBeenCalledWith(expect.objectContaining({
        serverURL: 'https://waline.example',
        path: standaloneRecoverPath,
        selector: '.standalone-recover-count',
        update: false,
      }))
      expect(fetchCalls.length - recoverFetchStart).toBe(1)
      standaloneRecoverApp.unmount()
      recoverDom.remove()
      await Promise.resolve()

      // R24 #8: Single primary counter whose POST returns 503 issues one read-only GET (`['POST', 'GET']`) and paints the counter without a second POST or duplicate GET on reattach.
      const singleFailContainer = document.createElement('div')
      const singleFailSpan = document.createElement('span')
      singleFailSpan.className = 'single-fail-primary-pv'
      const singleFailPath = '/posts/single-fail-primary'
      routePath.value = singleFailPath
      singleFailSpan.dataset.path = singleFailPath
      singleFailContainer.append(singleFailSpan)
      document.body.append(singleFailContainer)
      containers.push(singleFailContainer)
      const singleFailFetchStart = fetchCalls.length
      const releaseSingleFail1 = syncWalineMetaCounts(
        { serverURL: 'https://waline.example', pageview: '.single-fail-primary-pv', comment: false },
        singleFailPath,
      )
      await vi.waitFor(() => expect(fetchCalls.length - singleFailFetchStart).toBe(1))
      fetchCalls[singleFailFetchStart].resolve(new Response('Service Unavailable', { status: 503 }))
      await vi.waitFor(() => expect(fetchCalls.length - singleFailFetchStart).toBe(2))
      expect(fetchCalls.slice(singleFailFetchStart).map(c => c.init?.method ?? 'GET')).toEqual(['POST', 'GET'])
      fetchCalls[singleFailFetchStart + 1].resolve(new Response(JSON.stringify({ data: [{ time: 64 }] }), { status: 200 }))
      await vi.waitFor(() => expect(singleFailSpan.textContent).toBe('64'))
      const releaseSingleFail2 = syncWalineMetaCounts(
        { serverURL: 'https://waline.example', pageview: '.single-fail-primary-pv', comment: false },
        singleFailPath,
      )
      await Promise.resolve()
      expect(fetchCalls.slice(singleFailFetchStart).map(c => c.init?.method ?? 'GET')).toEqual(['POST', 'GET'])

      // R25 #8: Mounting WalineClient when failed-POST reconciliation already painted all spans does NOT issue a second GET.
      mocks.pageviewCount.mockClear()
      const singleFailClientMount = document.createElement('div')
      singleFailContainer.append(singleFailClientMount)
      const singleFailClientApp = createApp({
        render: () => h(WalineClient, {
          options: { serverURL: 'https://waline.example', pageview: '.single-fail-primary-pv', comment: false } as any,
        }),
      })
      singleFailClientApp.use(i18n)
      singleFailClientApp.mount(singleFailClientMount)
      apps.push(singleFailClientApp)
      await nextTick()
      await nextTick()
      await Promise.resolve()
      await Promise.resolve()
      expect(mocks.pageviewCount).not.toHaveBeenCalled()
      expect(fetchCalls.slice(singleFailFetchStart).map(c => c.init?.method ?? 'GET')).toEqual(['POST', 'GET'])
      singleFailClientApp.unmount()
      releaseSingleFail2()
      releaseSingleFail1()
      singleFailContainer.remove()

      // MUST_FIX 3 (Round 17): Toggling `siteConfig.comment.enable` off and back on inside `projects.vue`
      // without leaving `/projects` sends only 1 pageview POST; navigating away and returning sends a 2nd POST.
      const projectsPath = '/projects'
      routePath.value = projectsPath
      mocks.frontmatter.value = {}
      mocks.siteConfig.value = { statistics: { enable: false }, comment: { enable: true, lazy: false } }
      runtimeConfigRef.value = {
        addons: {
          'valaxy-addon-waline': { options: { serverURL: 'https://waline.example', pageview: true, comment: false } },
        },
      }
      const YunProjectsLayout = (await YunProjectsLayoutPromise).default
      const WalineClientComp = (await WalineClientPromise).default
      const YunWalineWithRealClient = defineComponent({
        name: 'YunWaline',
        setup() {
          return () => h(WalineClientComp, {
            options: runtimeConfigRef.value.addons['valaxy-addon-waline'].options,
          })
        },
      })
      const projectsFetchStart = fetchCalls.length
      const projectsContainer = document.createElement('div')
      document.body.append(projectsContainer)
      containers.push(projectsContainer)
      const projectsApp = createApp({
        render: () => h(YunProjectsLayout),
      })
      projectsApp.use(i18n)
      projectsApp.component('YunLayoutWrapper', defineComponent({
        setup(_, { slots }) {
          return () => h('div', slots.default?.())
        },
      }))
      projectsApp.component('YunProjects', defineComponent({
        setup() {
          return () => h('div', 'Projects')
        },
      }))
      projectsApp.component('YunSponsor', defineComponent({
        setup() {
          return () => null
        },
      }))
      projectsApp.component('YunComment', (await YunCommentPromise).default)
      projectsApp.component('YunCard', YunCardStub)
      projectsApp.component('ClientOnly', ClientOnly)
      projectsApp.component('YunSelect', YunSelectStub)
      projectsApp.component('YunWaline', YunWalineWithRealClient)
      projectsApp.mount(projectsContainer)
      apps.push(projectsApp)

      await vi.waitFor(() => expect(fetchCalls.length - projectsFetchStart).toBe(1))
      fetchCalls[projectsFetchStart].resolve(new Response(JSON.stringify({ data: [{ time: 88 }] }), { status: 200 }))
      await nextTick()

      // Toggle comment.enable off -> comment host & WalineClient unmount completely while remaining on /projects.
      mocks.siteConfig.value = { statistics: { enable: false }, comment: { enable: false, lazy: false } }
      await nextTick()
      await Promise.resolve()
      expect(hasActiveWalinePageviewSync('https://waline.example', projectsPath)).toBe(true)

      // Toggle comment.enable back on on the same route -> must NOT send a second increment POST.
      mocks.siteConfig.value = { statistics: { enable: false }, comment: { enable: true, lazy: false } }
      await nextTick()
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(fetchCalls.length - projectsFetchStart).toBe(1)

      // Navigate away to another route and return to `/projects` -> fresh visit sends POST #2.
      routePath.value = '/about'
      await nextTick()
      expect(hasActiveWalinePageviewSync('https://waline.example', projectsPath)).toBe(false)
      routePath.value = projectsPath
      await vi.waitFor(() => expect(fetchCalls.length - projectsFetchStart).toBe(2))
      fetchCalls[projectsFetchStart + 1].resolve(new Response(JSON.stringify({ data: [{ time: 89 }] }), { status: 200 }))
      await nextTick()

      projectsApp.unmount()
      projectsContainer.remove()
      await Promise.resolve()

      // MUST_FIX 4 (Round 17): Protocol-relative `//counter.example` on an HTTP page resolves to `http://counter.example`
      // for claims, increments, AND `pageviewCount({ update: false })` recovery reads.
      const prevLocation = window.location
      const httpLoc = {
        ...prevLocation,
        protocol: 'http:',
        origin: 'http://blog.example',
        href: 'http://blog.example/posts/proto-rel',
      }
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: httpLoc,
      })
      try {
        const protoPath = '/posts/proto-rel'
        routePath.value = protoPath
        const protoSpan = document.createElement('span')
        protoSpan.className = 'proto-rel-pv'
        protoSpan.dataset.path = protoPath
        const protoContainer = document.createElement('div')
        protoContainer.append(protoSpan)
        document.body.append(protoContainer)
        containers.push(protoContainer)
        const protoFetchStart = fetchCalls.length
        mocks.pageviewCount.mockClear()
        const protoApp = createApp({
          render: () => h(WalineClient, {
            options: { serverURL: '//counter.example', pageview: '.proto-rel-pv', comment: false } as any,
          }),
        })
        protoApp.use(i18n)
        protoApp.mount(protoContainer)
        apps.push(protoApp)

        await vi.waitFor(() => expect(fetchCalls.length - protoFetchStart).toBe(1))
        expect(fetchCalls[protoFetchStart].url).toContain('http://counter.example/api/article')
        fetchCalls[protoFetchStart].resolve(new Response('Service Unavailable', { status: 503 }))
        await vi.waitFor(() => expect(mocks.pageviewCount).toHaveBeenCalledTimes(1))
        expect(mocks.pageviewCount).toHaveBeenCalledWith(expect.objectContaining({
          serverURL: 'http://counter.example',
          path: protoPath,
          selector: '.proto-rel-pv',
          update: false,
        }))
        protoApp.unmount()
        protoContainer.remove()
        await Promise.resolve()
      }
      finally {
        Object.defineProperty(window, 'location', {
          configurable: true,
          value: prevLocation,
        })
      }

      // SHOULD_FIX 6 (Round 18): Batch DOM counter writes scan `.waline-pageview-count` and `.waline-comment-count` in O(1) queries.
      const batchContainer = document.createElement('div')
      document.body.append(batchContainer)
      containers.push(batchContainer)
      const batchPrimaryPath = '/posts/batch-primary/'
      const batchPaths = Array.from({ length: 25 }, (_, idx) => `/posts/batch-${idx}/`)
      for (const path of batchPaths) {
        const pv = document.createElement('span')
        pv.className = 'waline-pageview-count'
        pv.dataset.path = path
        const cm = document.createElement('span')
        cm.className = 'waline-comment-count'
        cm.dataset.path = path
        batchContainer.append(pv, cm)
      }
      const querySpy = vi.spyOn(document, 'querySelectorAll')
      const batchFetchStart = fetchCalls.length
      const releaseBatch = syncWalineMetaCounts(
        { serverURL: 'https://counter.example', pageview: true, comment: true },
        batchPrimaryPath,
      )

      await vi.waitFor(() => expect(fetchCalls.length - batchFetchStart).toBe(3))
      const pvPostIdx = fetchCalls.slice(batchFetchStart).findIndex(c => c.url.includes('/api/article') && (c.init?.method ?? 'GET') === 'POST')
      const pvGetIdx = fetchCalls.slice(batchFetchStart).findIndex(c => c.url.includes('/api/article') && (c.init?.method ?? 'GET') === 'GET')
      const cmIdx = fetchCalls.slice(batchFetchStart).findIndex(c => c.url.includes('/api/comment'))
      expect(pvPostIdx).not.toBe(-1)
      expect(pvGetIdx).not.toBe(-1)
      expect(cmIdx).not.toBe(-1)
      fetchCalls[batchFetchStart + pvPostIdx].resolve(new Response(JSON.stringify({
        data: [{ path: batchPrimaryPath, time: 1 }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      fetchCalls[batchFetchStart + pvGetIdx].resolve(new Response(JSON.stringify({
        data: batchPaths.map((path, i) => ({ path, time: i + 10 })),
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
      fetchCalls[batchFetchStart + cmIdx].resolve(new Response(JSON.stringify({
        data: batchPaths.map((_path, i) => i + 100),
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }))

      await vi.waitFor(() => {
        const firstPv = batchContainer.querySelector(`.waline-pageview-count[data-path="${batchPaths[0]}"]`)
        const lastCm = batchContainer.querySelector(`.waline-comment-count[data-path="${batchPaths[24]}"]`)
        expect(firstPv?.textContent).toBe('10')
        expect(lastCm?.textContent).toBe('124')
      })
      for (let i = 0; i < batchPaths.length; i++) {
        expect(batchContainer.querySelector(`.waline-pageview-count[data-path="${batchPaths[i]}"]`)?.textContent).toBe(String(i + 10))
        expect(batchContainer.querySelector(`.waline-comment-count[data-path="${batchPaths[i]}"]`)?.textContent).toBe(String(i + 100))
      }
      expect(querySpy.mock.calls.length).toBeLessThanOrEqual(8)
      querySpy.mockRestore()
      releaseBatch()
      batchContainer.remove()
      await Promise.resolve()
    }
    finally {
      window.removeEventListener('unhandledrejection', onUnhandledRejection)
    }
  })
})
