// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import { createI18n } from 'vue-i18n'
import PressNavBarSearch from '../../packages/valaxy-theme-press/components/PressNavBarSearch.vue'

const fetchFuseListData = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const localLoad = vi.hoisted(() => vi.fn())

const siteConfig = ref({
  search: {
    enable: true,
    provider: 'local' as 'algolia' | 'fuse' | 'local',
  },
})

vi.mock('valaxy', () => ({
  useSiteConfig: () => siteConfig,
  useAddonConfig: () => ref(undefined),
  useFuseSearch: (query: { value: string }) => ({
    results: computed(() => query.value ? [] : []),
    fetchFuseListData,
  }),
}))

vi.mock('../../packages/valaxy/client/composables/search/useLocalSearch', () => ({
  useLocalSearch: () => ({ results: shallowRef([]), loading: shallowRef(false), load: localLoad }),
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ fullPath: '/' }),
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('../../packages/valaxy-theme-press/components/PressLocalSearchModal.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'PressLocalSearchModalStub',
    props: { open: Boolean },
    emits: ['close'],
    template: '<div class="press-local-modal-stub" :data-open="String(open)" />',
  }),
}))

vi.mock('../../packages/valaxy-theme-press/components/PressFuseSearchModal.vue', () => ({
  __esModule: true,
  default: defineComponent({
    name: 'PressFuseSearchModalStub',
    props: { open: Boolean },
    emits: ['close'],
    template: '<div class="press-fuse-modal-stub" :data-open="String(open)" />',
  }),
}))

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        menu: { search: 'Search' },
        theme: { closeSearch: 'Close search' },
        search: { placeholder: 'Search...', loading: 'Loading...', hits: '{0} hits' },
      },
    },
  })
}

const cleanups: (() => void)[] = []

function setupTeleports() {
  const teleports = document.createElement('div')
  teleports.id = 'valaxy-teleports'
  document.body.append(teleports)
  return teleports
}

function mountNavBarSearch(provider: 'local' | 'fuse') {
  siteConfig.value = { search: { enable: true, provider } }
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp(PressNavBarSearch)
  app.use(createTestI18n())
  app.component('ClientOnly', defineComponent({
    setup(_, { slots }) {
      return () => slots.default?.()
    },
  }))
  app.mount(host)
  cleanups.push(() => {
    app.unmount()
    host.remove()
  })
  return host
}

beforeEach(() => {
  fetchFuseListData.mockClear()
  localLoad.mockClear()
  document.documentElement.style.overflow = ''
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
  document.querySelector('#valaxy-teleports')?.remove()
  document.documentElement.style.overflow = ''
})

describe('pressNavBarSearch lazy modals, shortcuts, and scroll lock', () => {
  it.each([
    ['local', '.press-local-modal-stub'],
    ['fuse', '.press-fuse-modal-stub'],
  ] as const)('mounts %s modal lazily on click and updates button a11y attributes', async (provider, selector) => {
    const host = mountNavBarSearch(provider)
    await nextTick()

    expect(host.querySelector(selector)).toBeNull()
    const btn = host.querySelector<HTMLButtonElement>('.press-search-btn')!
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    expect(btn.getAttribute('aria-label')).toBe('Search')

    btn.click()
    await vi.waitFor(() => {
      expect(host.querySelector(selector)).not.toBeNull()
    })
    expect(host.querySelector(selector)?.getAttribute('data-open')).toBe('true')
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    expect(btn.getAttribute('aria-label')).toBe('Close search')
  })

  it.each([
    ['local', '.press-local-modal-stub'],
    ['fuse', '.press-fuse-modal-stub'],
  ] as const)('opens %s modal on Cmd/Ctrl+K and / shortcuts, ignoring / inside inputs', async (provider, selector) => {
    const host = mountNavBarSearch(provider)
    await nextTick()

    const input = document.createElement('input')
    document.body.append(input)
    cleanups.push(() => input.remove())
    input.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    await nextTick()
    expect(host.querySelector(selector)).toBeNull()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))
    await vi.waitFor(() => {
      expect(host.querySelector(selector)?.getAttribute('data-open')).toBe('true')
    })

    // Toggle closed with Meta+K, then reopen with /
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))
    await nextTick()
    expect(host.querySelector(selector)?.getAttribute('data-open')).toBe('false')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }))
    await nextTick()
    expect(host.querySelector(selector)?.getAttribute('data-open')).toBe('true')
  })

  it('locks scroll when PressLocalSearchModal mounts open and releases it on unmount', async () => {
    const { default: RealLocalModal } = await vi.importActual<typeof import('../../packages/valaxy-theme-press/components/PressLocalSearchModal.vue')>(
      '../../packages/valaxy-theme-press/components/PressLocalSearchModal.vue',
    )
    setupTeleports()
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(defineComponent({
      setup() {
        return () => h(RealLocalModal, { open: true })
      },
    }))
    app.use(createTestI18n())
    app.component('ValaxyLocalSearch', defineComponent({
      props: { open: Boolean },
      template: '<div />',
    }))
    app.mount(host)
    await nextTick()

    expect(document.documentElement.style.overflow).toBe('hidden')

    app.unmount()
    host.remove()
    expect(document.documentElement.style.overflow).toBe('')
  })

  it('fetches Fuse data, locks scroll when PressFuseSearchModal mounts open, and releases lock on unmount', async () => {
    const { default: RealFuseModal } = await vi.importActual<typeof import('../../packages/valaxy-theme-press/components/PressFuseSearchModal.vue')>(
      '../../packages/valaxy-theme-press/components/PressFuseSearchModal.vue',
    )
    setupTeleports()
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(defineComponent({
      setup() {
        return () => h(RealFuseModal, { open: true })
      },
    }))
    app.use(createTestI18n())
    app.component('AppLink', defineComponent({
      props: { to: String },
      template: '<a :href="to"><slot /></a>',
    }))
    app.mount(host)
    await nextTick()

    expect(fetchFuseListData).toHaveBeenCalledTimes(1)
    expect(document.documentElement.style.overflow).toBe('hidden')

    app.unmount()
    host.remove()
    expect(document.documentElement.style.overflow).toBe('')
  })
})
