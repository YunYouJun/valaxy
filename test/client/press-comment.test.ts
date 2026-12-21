// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick } from 'vue'
import TwikooClient from '../../packages/valaxy-addon-twikoo/components/TwikooClient.vue'
import PressComment from '../../packages/valaxy-theme-press/components/PressComment.vue'
import ValaxyMain from '../../packages/valaxy-theme-press/components/ValaxyMain.vue'
import ClientOnly from '../../packages/valaxy/client/components/ClientOnly'

const mocks = vi.hoisted(() => ({
  init: vi.fn(),
  layout: 'default' as string | undefined,
  frontmatter: { value: {} as Record<string, any> },
  siteConfig: { value: { comment: { enable: true, lazy: false } } as Record<string, any> },
  themeConfig: { value: { comment: { enable: true } } as Record<string, any> },
  runtimeConfig: {
    value: {
      addons: {
        'valaxy-addon-waline': { options: { serverURL: 'https://waline.example.com' } },
      },
    } as Record<string, any>,
  },
}))

vi.mock('valaxy', () => ({
  onClickHref: () => undefined,
  useLayout: (name?: string) => computed(() => name ? mocks.layout === name : mocks.layout),
  useSidebar: () => ({ hasSidebar: false }),
  useValaxyI18n: () => ({ $tO: String }),
  useAddonConfig: (name: string) => computed(() => mocks.runtimeConfig.value.addons[name]),
  getAddonModule: (addon: any) => addon,
  isEmptyAddon: (addon: any) => Boolean(addon && addon.name === 'virtual:valaxy-addons:empty'),
  useConfig: () => computed(() => ({ themeConfig: mocks.themeConfig.value })),
  useFrontmatter: () => computed(() => mocks.frontmatter.value),
  useRuntimeConfig: () => computed(() => mocks.runtimeConfig.value),
  useSiteConfig: () => computed(() => mocks.siteConfig.value),
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/guide' }),
  useRouter: () => ({}),
}))

vi.mock('../../packages/valaxy-addon-twikoo/client/script', () => ({
  loadTwikooScript: async () => ({ init: mocks.init }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ locale: { value: 'en' }, t: (key: string) => key }),
}))

vi.mock('valaxy-addon-waline', () => ({
  name: 'valaxy-addon-waline',
  useAddonWaline: () => computed(() => mocks.runtimeConfig.value.addons?.['valaxy-addon-waline']),
}))

vi.mock('valaxy-addon-twikoo', () => ({
  name: 'valaxy-addon-twikoo',
}))

const WalineStub = defineComponent({
  name: 'WalineClient',
  props: {
    options: {
      type: Object,
      default: () => ({}),
    },
  },
  setup(props) {
    return () => h('div', { 'class': 'press-waline-stub', 'data-server-url': (props.options as any)?.serverURL }, 'Waline')
  },
})

async function flush() {
  await Promise.resolve()
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
}

describe('valaxy-theme-press PressComment', () => {
  const apps: Array<ReturnType<typeof createApp>> = []
  const containers: HTMLElement[] = []
  const disconnectSpy = vi.fn()
  let intersectionCallback: ((entries: IntersectionObserverEntry[]) => void) | undefined
  const observeSpy = vi.fn()

  beforeEach(() => {
    mocks.layout = 'default'
    mocks.init.mockClear()
    mocks.frontmatter.value = {}
    mocks.siteConfig.value = { comment: { enable: true, lazy: false } }
    mocks.themeConfig.value = { comment: { enable: true } }
    mocks.runtimeConfig.value = {
      addons: {
        'valaxy-addon-waline': { options: { serverURL: 'https://waline.example.com' } },
      },
    }
    disconnectSpy.mockClear()
    observeSpy.mockClear()
    intersectionCallback = undefined
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: IntersectionObserverEntry[]) => void) {
        intersectionCallback = callback
      }

      observe = observeSpy
      disconnect = disconnectSpy
    })
  })

  afterEach(() => {
    while (apps.length)
      apps.pop()?.unmount()
    while (containers.length)
      containers.pop()?.remove()
    vi.unstubAllGlobals()
  })

  async function mountComment(render: () => ReturnType<typeof h> = () => h(PressComment)) {
    const container = document.createElement('div')
    document.body.append(container)
    containers.push(container)

    const app = createApp({ render })
    app.component('PressComment', PressComment)
    app.component('PressDocFooter', () => h('footer'))
    for (const name of ['ValaxyMd', 'PressAside', 'PressPostActions'])
      app.component(name, () => null)
    app.component('ClientOnly', ClientOnly)
    app.component('WalineClient', WalineStub)
    app.component('TwikooClient', TwikooClient)
    app.mount(container)
    apps.push(app)
    await flush()
    return container
  }

  it.each([undefined, 'default'])('renders comments after the document footer with layout %s', async (layout) => {
    mocks.layout = layout
    const container = await mountComment(() => h(ValaxyMain, { frontmatter: {} }))
    expect(container.querySelector('.press-doc > footer + .press-comment')).not.toBeNull()
  })

  it('prefers Waline when both addons are enabled', async () => {
    mocks.runtimeConfig.value.addons['valaxy-addon-twikoo'] = { options: { envId: 'test' } }
    const container = await mountComment()
    await vi.waitFor(() => expect(container.querySelector('.press-waline-stub')).not.toBeNull())
    expect(container.querySelector('#tcomment')).toBeNull()
  })

  it('preserves the comment slot when main-content is overridden', async () => {
    mocks.runtimeConfig.value = { addons: {} }
    const container = await mountComment(() => h(ValaxyMain, { frontmatter: {} }, {
      'main-content': () => 'custom content',
      'comment': () => 'custom comments',
    }))
    expect(container.querySelector('.press-doc')?.textContent).toBe('custom contentcustom comments')
  })

  it.each(['home', 'post', 'posts', 'tags'])('omits default comments on %s', async (layout) => {
    mocks.layout = layout
    const container = await mountComment(() => h(ValaxyMain, { frontmatter: {} }))
    expect(container.querySelector('.press-comment')).toBeNull()
  })

  it('renders nothing when Press comments are disabled', async () => {
    mocks.themeConfig.value = { comment: { enable: false } }
    const container = await mountComment()
    expect(container.querySelector('.press-comment')).toBeNull()
  })

  it('renders nothing when site comments are disabled', async () => {
    mocks.siteConfig.value = { comment: { enable: false, lazy: false } }
    const container = await mountComment()
    expect(container.querySelector('.press-comment')).toBeNull()
  })

  it('renders nothing when the page opts out with frontmatter comment: false', async () => {
    mocks.frontmatter.value = { comment: false }
    const container = await mountComment()
    expect(container.querySelector('.press-comment')).toBeNull()
  })

  it('renders nothing without an enabled comment addon', async () => {
    mocks.runtimeConfig.value = { addons: {} }
    const container = await mountComment()
    expect(container.querySelector('.press-comment')).toBeNull()
  })

  it('renders the Waline client with addon options by default', async () => {
    const container = await mountComment()
    expect(container.querySelector('.press-comment')).not.toBeNull()
    await vi.waitFor(() => expect(container.querySelector('.press-waline-stub')).not.toBeNull())
    expect(container.querySelector('.press-waline-stub')?.getAttribute('data-server-url')).toBe('https://waline.example.com')
    expect(container.querySelector('.press-comment-placeholder')).toBeNull()
  })

  it('renders the Twikoo client when only Twikoo is enabled', async () => {
    mocks.siteConfig.value.cdn = { prefix: '/' }
    mocks.runtimeConfig.value = { addons: { 'valaxy-addon-twikoo': { options: { envId: 'test' } } } }
    const container = await mountComment()
    await vi.waitFor(() => expect(mocks.init).toHaveBeenCalledWith(expect.objectContaining({ envId: 'test', path: '/guide' })))
    expect(container.querySelector('.press-waline-stub')).toBeNull()
  })

  it('defers mounting until the load button is clicked when lazy loading is enabled', async () => {
    mocks.siteConfig.value = { comment: { enable: true, lazy: true } }
    const container = await mountComment()
    expect(container.querySelector('.press-comment-placeholder')).not.toBeNull()
    expect(container.querySelector('.press-waline-stub')).toBeNull()
    expect(observeSpy).toHaveBeenCalledTimes(1)

    container.querySelector<HTMLButtonElement>('.press-comment-load-btn')!.click()
    await vi.waitFor(() => expect(container.querySelector('.press-waline-stub')).not.toBeNull())
    expect(container.querySelector('.press-comment-placeholder')).toBeNull()
    expect(disconnectSpy).toHaveBeenCalled()
  })

  it('activates lazy comments when the comment section approaches the viewport', async () => {
    mocks.siteConfig.value = { comment: { enable: true, lazy: true } }
    const container = await mountComment()
    expect(container.querySelector('.press-waline-stub')).toBeNull()

    intersectionCallback?.([{ isIntersecting: true } as IntersectionObserverEntry])
    await vi.waitFor(() => expect(container.querySelector('.press-waline-stub')).not.toBeNull())
  })

  it('lets frontmatter lazyComment override the global lazy setting', async () => {
    mocks.siteConfig.value = { comment: { enable: true, lazy: true } }
    mocks.frontmatter.value = { lazyComment: false }
    const container = await mountComment()
    await vi.waitFor(() => expect(container.querySelector('.press-waline-stub')).not.toBeNull())
    expect(container.querySelector('.press-comment-placeholder')).toBeNull()
  })
})
