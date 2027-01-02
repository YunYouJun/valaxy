// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick, reactive, ref, shallowRef } from 'vue'
import { createI18n } from 'vue-i18n'
import PressFuseSearchModal from '../../packages/valaxy-theme-press/components/PressFuseSearchModal.vue'
import PressLocalSearchModal from '../../packages/valaxy-theme-press/components/PressLocalSearchModal.vue'
import YunLocalSearch from '../../packages/valaxy-theme-yun/client/components/YunLocalSearch.vue'
import YunCollectionMobile from '../../packages/valaxy-theme-yun/components/collection/YunCollectionMobile.vue'
import YunStratoSidebar from '../../packages/valaxy-theme-yun/components/theme/strato/YunStratoSidebar.vue'
import YunDrawerHeader from '../../packages/valaxy-theme-yun/components/ui/YunDrawerHeader.vue'
import YunAside from '../../packages/valaxy-theme-yun/components/YunAside.vue'
import YunDocsSidebar from '../../packages/valaxy-theme-yun/components/YunDocsSidebar.vue'
import YunFullscreenMenu from '../../packages/valaxy-theme-yun/components/YunFullscreenMenu.vue'
import { useYunAppStore } from '../../packages/valaxy-theme-yun/stores'

const fetchFuseListData = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const route = reactive({ fullPath: '/guide/start', path: '/guide/start', meta: {} as Record<string, unknown> })
const frontmatter = ref<{ aside?: boolean, toc?: boolean }>({ aside: true, toc: true })
const themeConfig = ref({
  sidebar: {
    '/guide/': [
      { text: 'Start', link: '/guide/start' },
      { text: 'Next', link: '/guide/next' },
    ],
  },
  pages: [
    { name: 'About', url: '/about', icon: 'i-ri-user-line' },
  ],
})
const siteConfig = ref({
  social: [
    { name: 'GitHub', link: 'https://github.com/YunYouJun/valaxy', icon: 'i-ri-github-line' },
  ],
})
const mockCollection = ref<{ key: string, title: string } | null>({
  key: 'guide',
  title: 'Guide Collection',
})

vi.mock('valaxy', () => ({
  useFrontmatter: () => frontmatter,
  useSiteConfig: () => siteConfig,
  useScreenSize: () => ({
    isMobile: ref(true),
    isDesktop: ref(false),
  }),
  useWindowScrollY: () => ref(0),
  useFuseSearch: (query: { value: string }) => ({
    results: computed(() => query.value
      ? [{ item: { title: 'Test Article', link: '/posts/test', excerpt: 'Excerpt' }, refIndex: 0 }]
      : []),
    fetchFuseListData,
  }),
}))

vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('../../packages/valaxy-theme-yun/composables', () => ({
  useThemeConfig: () => themeConfig,
}))

vi.mock('../../packages/valaxy-theme-yun/composables/collection', () => ({
  useYunCollection: () => ({ collection: mockCollection }),
}))

const cleanups: (() => void)[] = []

function createTestI18n() {
  return createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        menu: { title: 'Menu', search: 'Search' },
        sidebar: { overview: 'Overview', toc: 'Table of Contents' },
        theme: {
          closeSearch: 'Close search',
          closeMenu: 'Close menu',
          closeOutline: 'Close contents',
          docsSidebar: 'Documentation navigation',
          collectionContents: 'Collection contents',
        },
        search: {
          placeholder: 'Searching...',
          loading: 'Loading...',
          hits: '{count} results found',
          no_results: 'No results found',
          no_results_hint: 'Try adjusting your search terms',
        },
      },
    },
  })
}

function mockMatchMedia(matchesMap: Record<string, boolean>) {
  const original = window.matchMedia
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: Boolean(matchesMap[query]),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
  cleanups.push(() => {
    window.matchMedia = original
  })
}

function setupTeleports() {
  const teleports = document.createElement('div')
  teleports.id = 'valaxy-teleports'
  document.body.append(teleports)
  return teleports
}

function createLocalSearchStub() {
  const query = ref('')
  const loading = ref(false)
  const results = computed(() => query.value
    ? [{ id: '/posts/test', title: 'Test Result', titles: ['Section'], score: 10 }]
    : [])
  return defineComponent({
    name: 'ValaxyLocalSearch',
    props: { open: Boolean },
    emits: ['close'],
    setup(_, { slots, emit }) {
      function updateQuery(val: string) {
        query.value = val
      }
      function navigate() {
        emit('close')
      }
      function onKeydown(e: KeyboardEvent) {
        if (e.key === 'Escape') {
          e.preventDefault()
          emit('close')
        }
      }
      return () => slots.default?.({
        query: query.value,
        results: results.value,
        loading: loading.value,
        selectedIndex: 0,
        updateQuery,
        navigate,
        onKeydown,
        getPageTitle: (id: string) => id,
        getSectionTitle: (r: { title: string }) => r.title,
      })
    },
  })
}

function getAccessibleName(dialog: HTMLElement): string {
  const labelledBy = dialog.getAttribute('aria-labelledby')
  if (labelledBy) {
    const labelEl = document.getElementById(labelledBy)
    if (labelEl?.textContent?.trim())
      return labelEl.textContent.trim()
  }
  return dialog.getAttribute('aria-label')?.trim() || ''
}

beforeEach(() => {
  setActivePinia(createPinia())
  route.fullPath = '/guide/start'
  route.path = '/guide/start'
  frontmatter.value = { aside: true, toc: true }
  document.body.innerHTML = ''
  document.documentElement.style.overflow = ''
  mockMatchMedia({})
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
  document.body.innerHTML = ''
  document.documentElement.style.overflow = ''
})

describe('search modals accessibility with reka-ui Dialog', () => {
  it('pressLocalSearchModal exposes dialog semantics, labeled input, polite status region, and Escape focus restoration', async () => {
    const teleports = setupTeleports()
    const trigger = document.createElement('button')
    trigger.className = 'press-search-btn'
    document.body.append(trigger)
    trigger.focus()

    const open = shallowRef(true)
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(defineComponent({
      setup() {
        return () => h(PressLocalSearchModal, {
          open: open.value,
          onClose: () => { open.value = false },
        })
      },
    }))
    app.use(createTestI18n())
    app.component('ValaxyLocalSearch', createLocalSearchStub())
    app.mount(host)
    cleanups.push(() => app.unmount())
    await nextTick()
    await nextTick()

    const dialog = teleports.querySelector<HTMLElement>('[role="dialog"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(getAccessibleName(dialog)).toBe('Search')

    const input = dialog.querySelector<HTMLInputElement>('input')!
    expect(input.getAttribute('aria-label')).toBe('Search')
    expect(document.activeElement).toBe(input)

    const status = dialog.querySelector<HTMLElement>('[role="status"][aria-live="polite"]')!
    expect(status).not.toBeNull()

    input.value = 'test'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(status.textContent).toContain('1 results found')
    expect(document.activeElement).toBe(input)

    // Press Escape from close button (not just input)
    const closeBtn = dialog.querySelector<HTMLButtonElement>('.press-search-close')!
    closeBtn.focus()
    closeBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(open.value).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('pressFuseSearchModal exposes dialog semantics, labeled input, polite status region, and global Escape focus restoration', async () => {
    const teleports = setupTeleports()
    const trigger = document.createElement('button')
    trigger.className = 'press-search-btn'
    document.body.append(trigger)
    trigger.focus()

    const open = shallowRef(true)
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(defineComponent({
      setup() {
        return () => h(PressFuseSearchModal, {
          open: open.value,
          onClose: () => { open.value = false },
        })
      },
    }))
    app.use(createTestI18n())
    app.component('AppLink', defineComponent({
      props: { to: String },
      template: '<a :href="to"><slot /></a>',
    }))
    app.mount(host)
    cleanups.push(() => app.unmount())
    await nextTick()
    await nextTick()

    const dialog = teleports.querySelector<HTMLElement>('[role="dialog"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(getAccessibleName(dialog)).toBe('Search')

    const input = dialog.querySelector<HTMLInputElement>('input')!
    expect(input.getAttribute('aria-label')).toBe('Search')
    expect(document.activeElement).toBe(input)

    const status = dialog.querySelector<HTMLElement>('[role="status"][aria-live="polite"]')!
    expect(status).not.toBeNull()

    input.value = 'test'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(status.textContent).toContain('1 results found')
    expect(document.activeElement).toBe(input)

    // Press Escape from close button (global Escape, not input-bound)
    const closeBtn = dialog.querySelector<HTMLButtonElement>('.press-search-close')!
    closeBtn.focus()
    closeBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(open.value).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('yunLocalSearch exposes dialog semantics, labeled input, polite status region, and Escape focus restoration', async () => {
    const teleports = setupTeleports()
    const trigger = document.createElement('button')
    trigger.className = 'yun-search-btn'
    document.body.append(trigger)
    trigger.focus()

    const open = shallowRef(true)
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(defineComponent({
      setup() {
        return () => h(YunLocalSearch, {
          open: open.value,
          returnFocusTo: trigger,
          onClose: () => { open.value = false },
        })
      },
    }))
    app.use(createTestI18n())
    app.component('ValaxyLocalSearch', createLocalSearchStub())
    app.mount(host)
    cleanups.push(() => app.unmount())
    await nextTick()
    await nextTick()

    const dialog = teleports.querySelector<HTMLElement>('[role="dialog"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(getAccessibleName(dialog)).toBe('Search')

    const input = dialog.querySelector<HTMLInputElement>('input')!
    expect(input.getAttribute('aria-label')).toBe('Search')
    expect(document.activeElement).toBe(input)

    const status = dialog.querySelector<HTMLElement>('[role="status"][aria-live="polite"]')!
    expect(status).not.toBeNull()

    input.value = 'test'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(status.textContent).toContain('1 results found')
    expect(document.activeElement).toBe(input)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(open.value).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })
})

describe('conditional mobile drawers accessibility with reka-ui Dialog', () => {
  it('yunFullscreenMenu exposes modal dialog, moves focus inside on open, and restores focus on Escape', async () => {
    const teleports = setupTeleports()
    const nav = document.createElement('div')
    nav.className = 'yun-nav-menu'
    const hamburger = document.createElement('button')
    hamburger.className = 'vt-hamburger'
    nav.append(hamburger)
    document.body.append(nav)
    hamburger.focus()

    const pinia = createPinia()
    setActivePinia(pinia)
    const yunApp = useYunAppStore()

    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(YunFullscreenMenu)
    app.use(pinia)
    app.use(createTestI18n())
    app.component('YunSiteInfo', defineComponent({ template: '<a href="/" class="site-link">Site</a>' }))
    app.component('YunGradientDivider', defineComponent({ template: '<hr />' }))
    app.component('YunPostsInfo', defineComponent({ template: '<a href="/posts">Posts</a>' }))
    app.component('YunSocialLinks', defineComponent({ template: '<a href="https://example.com">Social</a>' }))
    app.component('YunSidebarLinks', defineComponent({ template: '<a href="/about">About</a>' }))
    app.component('YunConfig', defineComponent({ template: '<button type="button">Theme</button>' }))
    app.mount(host)
    cleanups.push(() => app.unmount())

    yunApp.fullscreenMenu.isOpen = true
    await nextTick()
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    const dialog = teleports.querySelector<HTMLElement>('[role="dialog"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(getAccessibleName(dialog)).toBe('Overview')
    expect(dialog.contains(document.activeElement)).toBe(true)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(yunApp.fullscreenMenu.isOpen).toBe(false)
    expect(document.activeElement).toBe(hamburger)
  })

  it('yunFullscreenMenu lets the navbar hamburger toggle close cleanly on pointerdown + click', async () => {
    setupTeleports()
    const pinia = createPinia()
    setActivePinia(pinia)
    const yunApp = useYunAppStore()

    const nav = document.createElement('div')
    nav.className = 'yun-nav-menu'
    const hamburger = document.createElement('button')
    hamburger.className = 'vt-hamburger'
    hamburger.addEventListener('click', () => yunApp.fullscreenMenu.toggle())
    nav.append(hamburger)
    document.body.append(nav)

    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(YunFullscreenMenu)
    app.use(pinia)
    app.use(createTestI18n())
    app.component('YunSiteInfo', defineComponent({ template: '<a href="/" class="site-link">Site</a>' }))
    app.component('YunGradientDivider', defineComponent({ template: '<hr />' }))
    app.component('YunPostsInfo', defineComponent({ template: '<a href="/posts">Posts</a>' }))
    app.component('YunSocialLinks', defineComponent({ template: '<a href="https://example.com">Social</a>' }))
    app.component('YunSidebarLinks', defineComponent({ template: '<a href="/about">About</a>' }))
    app.component('YunConfig', defineComponent({ template: '<button type="button">Theme</button>' }))
    app.mount(host)
    cleanups.push(() => app.unmount())

    yunApp.fullscreenMenu.isOpen = true
    await nextTick()
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    hamburger.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await nextTick()
    expect(yunApp.fullscreenMenu.isOpen).toBe(true)

    hamburger.click()
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(yunApp.fullscreenMenu.isOpen).toBe(false)
    expect(document.activeElement).toBe(hamburger)
  })

  it('yunDocsSidebar exposes modal dialog, focuses close button on open, and restores trigger focus on Escape', async () => {
    const teleports = setupTeleports()
    const open = ref(false)
    const host = document.createElement('div')
    document.body.append(host)

    const app = createApp(defineComponent({
      setup() {
        return () => h(YunDocsSidebar, {
          'open': open.value,
          'onUpdate:open': (v: boolean) => { open.value = v },
        })
      },
    }))
    app.use(createTestI18n())
    app.component('YunDrawerHeader', YunDrawerHeader)
    app.component('YunDocsSidebarNav', defineComponent({
      props: { items: Array },
      emits: ['navigate'],
      template: '<a href="/guide/next" @click.prevent="$emit(\'navigate\')">Next</a>',
    }))
    app.mount(host)
    cleanups.push(() => app.unmount())
    await nextTick()

    const trigger = host.querySelector<HTMLButtonElement>('.yun-docs-sidebar-trigger')!
    trigger.focus()
    trigger.click()
    await nextTick()
    await nextTick()

    const dialog = teleports.querySelector<HTMLElement>('#yun-docs-sidebar[role="dialog"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(getAccessibleName(dialog)).toBe('Documentation navigation')
    expect(document.activeElement).toBe(dialog.querySelector('.yun-drawer-close'))

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(open.value).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('yunCollectionMobile preserves nested .yun-select-content Escape dismissal before closing drawer', async () => {
    const teleports = setupTeleports()
    const open = ref(true)
    const trigger = document.createElement('button')
    trigger.setAttribute('aria-controls', 'yun-collection-menu')
    trigger.setAttribute('aria-expanded', 'false')
    document.body.append(trigger)

    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(defineComponent({
      setup() {
        return () => h(YunCollectionMobile, {
          'open': open.value,
          'onUpdate:open': (v: boolean) => { open.value = v },
        })
      },
    }))
    app.use(createTestI18n())
    app.component('YunDrawerHeader', YunDrawerHeader)
    app.component('YunCollectionSidebar', defineComponent({
      template: '<div class="yun-collection-sidebar"><a href="/collection/1">Item 1</a></div>',
    }))
    app.mount(host)
    cleanups.push(() => app.unmount())
    await nextTick()
    await nextTick()

    const dialog = teleports.querySelector<HTMLElement>('#yun-collection-menu[role="dialog"]')!
    expect(dialog).not.toBeNull()
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(getAccessibleName(dialog)).toBe('Collection contents')
    expect(document.activeElement).toBe(dialog.querySelector('.yun-drawer-close'))

    // Simulate an open nested select popover (.yun-select-content)
    const selectContent = document.createElement('div')
    selectContent.className = 'yun-select-content'
    selectContent.setAttribute('data-state', 'open')
    const selectOption = document.createElement('button')
    selectContent.append(selectOption)
    teleports.append(selectContent)

    selectOption.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    expect(open.value).toBe(true)

    // After select popover closes, Escape closes the drawer and restores focus
    selectContent.remove()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(open.value).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })
})

describe('responsive persistent drawers accessibility with reka-ui FocusScope', () => {
  it('yunAside is inert when closed on compact viewports, exposes modal dialog when open, and respects keepHeadingFocus', async () => {
    mockMatchMedia({ '(max-width: 1279px)': true })
    const pinia = createPinia()
    setActivePinia(pinia)
    const yun = useYunAppStore()

    const trigger = document.createElement('button')
    trigger.setAttribute('aria-controls', 'yun-page-outline')
    trigger.setAttribute('aria-expanded', 'false')
    document.body.append(trigger)

    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(YunAside)
    app.use(pinia)
    app.use(createTestI18n())
    app.component('YunDrawerHeader', YunDrawerHeader)
    app.component('YunOutline', defineComponent({
      emits: ['select'],
      template: '<a href="#section-1" class="outline-link" @click.prevent="$emit(\'select\')">Section 1</a>',
    }))
    app.mount(host)
    cleanups.push(() => app.unmount())
    await nextTick()

    const aside = host.querySelector<HTMLElement>('#yun-page-outline')!
    expect(aside.hasAttribute('inert')).toBe(true)
    expect(aside.getAttribute('role')).toBe('dialog')
    expect(aside.getAttribute('aria-modal')).toBeNull()

    // Open drawer
    trigger.focus()
    yun.rightSidebar.isOpen = true
    await nextTick()
    await nextTick()

    expect(aside.hasAttribute('inert')).toBe(false)
    expect(aside.getAttribute('aria-modal')).toBe('true')
    expect(aside.getAttribute('aria-label')).toBe('Table of Contents')
    expect(document.activeElement).toBe(aside.querySelector('.yun-drawer-close'))

    // Global Escape closes drawer and restores focus to trigger
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    await nextTick()

    expect(yun.rightSidebar.isOpen).toBe(false)
    expect(aside.hasAttribute('inert')).toBe(true)
    expect(document.activeElement).toBe(trigger)

    // Reopen and select heading: keepHeadingFocus prevents restoring focus to trigger
    const heading = document.createElement('h2')
    heading.tabIndex = -1
    document.body.append(heading)
    yun.rightSidebar.isOpen = true
    await nextTick()
    await nextTick()

    // While open, FocusScope traps focus inside the aside (attempting to focus outside stays inside)
    heading.focus()
    expect(aside.contains(document.activeElement)).toBe(true)

    aside.querySelector<HTMLAnchorElement>('.outline-link')!.click()
    await nextTick()
    heading.focus()
    await nextTick()

    expect(yun.rightSidebar.isOpen).toBe(false)
    expect(document.activeElement).toBe(heading)
    expect(document.activeElement).not.toBe(trigger)
  })

  it('yunStratoSidebar is inert when closed on compact viewports, exposes modal dialog when open, and closes on Escape', async () => {
    mockMatchMedia({ '(max-width: 767px)': true })
    const pinia = createPinia()
    setActivePinia(pinia)
    const yun = useYunAppStore()

    const navLeft = document.createElement('div')
    navLeft.className = 'yun-strato-nav-left'
    const trigger = document.createElement('button')
    trigger.className = 'sidebar-toggle'
    navLeft.append(trigger)
    document.body.append(navLeft)

    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(YunStratoSidebar)
    app.use(pinia)
    app.use(createTestI18n())
    app.component('YunOverlay', defineComponent({
      props: { show: Boolean },
      template: '<div v-if="show" class="yun-overlay" />',
    }))
    app.component('YunOverview', defineComponent({
      template: '<a href="/" class="overview-link">Overview</a>',
    }))
    app.mount(host)
    cleanups.push(() => app.unmount())
    await nextTick()

    const sidebar = host.querySelector<HTMLElement>('#yun-left-sidebar')!
    expect(sidebar.hasAttribute('inert')).toBe(true)
    expect(sidebar.getAttribute('role')).toBe('dialog')
    expect(sidebar.getAttribute('aria-modal')).toBeNull()

    // Open sidebar
    trigger.focus()
    yun.leftSidebar.isOpen = true
    await nextTick()
    await nextTick()

    expect(sidebar.hasAttribute('inert')).toBe(false)
    expect(sidebar.getAttribute('aria-modal')).toBe('true')
    expect(sidebar.getAttribute('aria-label')).toBe('Overview')
    expect(document.activeElement).toBe(sidebar.querySelector('.overview-link'))

    // Global Escape closes sidebar and restores focus to trigger
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    await nextTick()

    expect(yun.leftSidebar.isOpen).toBe(false)
    expect(sidebar.hasAttribute('inert')).toBe(true)
    expect(document.activeElement).toBe(trigger)
  })
})
