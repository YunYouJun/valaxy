// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, reactive, ref } from 'vue'
import VAGallery from '../../packages/valaxy-addon-lightgallery/components/VAGallery.vue'
import VAPhoto from '../../packages/valaxy-addon-lightgallery/components/VAPhoto.vue'
import YunNavMenuTitle from '../../packages/valaxy-theme-yun/components/menu/YunNavMenuTitle.vue'
import YunCategory from '../../packages/valaxy-theme-yun/components/YunCategory.vue'
import YunLayoutPostTag from '../../packages/valaxy-theme-yun/components/YunLayoutPostTag.vue'
import ValaxyDecrypt from '../../packages/valaxy/client/components/ValaxyDecrypt.vue'
import ValaxyGalleryDecrypt from '../../packages/valaxy/client/components/ValaxyGalleryDecrypt.vue'

const decryptSpy = vi.hoisted(() => vi.fn())
const routerPushSpy = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const routeState = vi.hoisted(() => ({ ref: null as any }))
const yunAppState = vi.hoisted(() => ({ ref: null as any }))
const frontmatterState = vi.hoisted(() => ({ ref: null as any }))
const lightGallerySettings = vi.hoisted(() => ({ value: null as any }))

vi.mock('lightgallery/vue/LightGalleryVue.umd.min.js', () => ({
  default: defineComponent({
    name: 'LightGalleryMock',
    props: {
      settings: {
        type: Object,
        default: undefined,
      },
    },
    setup(props, { slots }) {
      lightGallerySettings.value = props.settings
      return () => h('div', { class: 'lightgallery-mock' }, slots.default?.())
    },
  }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key === 'post.decrypt' ? 'DECRYPT' : key,
  }),
}))

vi.mock('vue-router', () => ({
  RouterLink: defineComponent({
    name: 'RouterLink',
    props: {
      to: {
        type: [String, Object],
        required: true,
      },
    },
    setup(props, { attrs, slots }) {
      return () => h('a', { ...attrs, href: typeof props.to === 'string' ? props.to : '/' }, slots.default?.())
    },
  }),
  useRoute: () => routeState.ref ??= reactive({ path: '/posts/hello', query: {} }),
  useRouter: () => ({
    push: routerPushSpy,
  }),
}))

vi.mock('valaxy', () => ({
  escapeHtml: (str: string) => str,
  isCategoryList: (item: any) => Boolean(item && item.children instanceof Map),
  runContentUpdated: vi.fn(),
  useDecrypt: () => ({ decrypt: decryptSpy }),
  useFrontmatter: () => frontmatterState.ref ??= ref({ title: 'Hello Post', subtitle: '' }),
  useSiteConfig: () => ref({ title: 'Valaxy Site' }),
  useValaxyI18n: () => ({
    $t: (val: string) => val,
    $tO: (val: string) => val,
    $tTag: (val: string) => val,
    $tCategory: (val: string) => val,
  }),
}))

vi.mock('../../packages/valaxy-theme-yun/stores', () => ({
  useYunAppStore: () => yunAppState.ref ??= reactive({
    scrollY: 0,
    isStrato: false,
    isNimbo: true,
  }),
}))

describe('native accessible controls', () => {
  const cleanups: (() => void)[] = []

  beforeEach(() => {
    decryptSpy.mockReset().mockResolvedValue('<p>Unlocked</p>')
    routerPushSpy.mockReset().mockResolvedValue(undefined)
    lightGallerySettings.value = null
    if (routeState.ref)
      routeState.ref.path = '/posts/hello'
    if (yunAppState.ref) {
      yunAppState.ref.scrollY = 0
      yunAppState.ref.isStrato = false
      yunAppState.ref.isNimbo = true
    }
    if (frontmatterState.ref)
      frontmatterState.ref.value = { title: 'Hello Post', subtitle: '' }
    document.body.innerHTML = ''
  })

  afterEach(() => {
    for (const fn of cleanups.splice(0))
      fn()
  })

  function mountComponent(component: any, props: Record<string, any> = {}, attrs: Record<string, any> = {}) {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const app = createApp(defineComponent({
      setup: () => () => h(component, { ...props, ...attrs }),
    }))
    app.directive('motion', {})
    app.component('RouterLink', defineComponent({
      name: 'RouterLink',
      props: {
        to: {
          type: [String, Object],
          required: true,
        },
      },
      setup(linkProps, { attrs: linkAttrs, slots }) {
        return () => h('a', { ...linkAttrs, href: typeof linkProps.to === 'string' ? linkProps.to : '/' }, slots.default?.())
      },
    }))
    app.component('VAPhoto', VAPhoto)
    app.component('ValaxyDynamicComponent', defineComponent({ setup: () => () => h('div', 'Decrypted') }))
    app.component('YunCategoryChildItem', defineComponent({ setup: () => () => h('div') }))
    app.mount(container)
    cleanups.push(() => app.unmount())
    return container
  }

  it('renders a form with a native submit button and localized aria-label in ValaxyDecrypt', async () => {
    const container = mountComponent(ValaxyDecrypt, { encryptedContent: 'cipher' })
    const form = container.querySelector('form.decrypt-password-container')
    const button = form?.querySelector('button[type="submit"]')

    expect(form).not.toBeNull()
    expect(button).not.toBeNull()
    expect(button?.getAttribute('aria-label')).toBe('DECRYPT')

    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await nextTick()
    expect(decryptSpy).toHaveBeenCalledWith('', 'cipher')
  })

  it('renders a form with a native submit button and localized aria-label in ValaxyGalleryDecrypt', async () => {
    decryptSpy.mockResolvedValue('[]')
    const container = mountComponent(ValaxyGalleryDecrypt, { encryptedPhotos: 'cipher-gallery' })
    const form = container.querySelector('form.decrypt-password-container')
    const button = form?.querySelector('button[type="submit"]')

    expect(form).not.toBeNull()
    expect(button).not.toBeNull()
    expect(button?.getAttribute('aria-label')).toBe('DECRYPT')

    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await nextTick()
    expect(decryptSpy).toHaveBeenCalledWith('', 'cipher-gallery')
  })

  it('renders a native button with type="button" and forwards aria-pressed in YunLayoutPostTag', () => {
    const onClick = vi.fn()
    const container = mountComponent(
      YunLayoutPostTag,
      { title: 'vue', count: 3 },
      { 'aria-pressed': true, onClick },
    )
    const button = container.querySelector('button.post-tag')
    expect(button).not.toBeNull()
    expect(button?.getAttribute('type')).toBe('button')
    expect(button?.getAttribute('aria-pressed')).toBe('true')
    expect(button?.textContent).toContain('#vue')

    button!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('renders category label as a native button that navigates to the category in YunCategory', async () => {
    const container = mountComponent(YunCategory, {
      parentKey: 'Notes',
      category: {
        name: 'Notes',
        total: 4,
        children: new Map(),
      },
    })
    const button = container.querySelector('button.category-name')
    expect(button).not.toBeNull()
    expect(button?.getAttribute('type')).toBe('button')
    expect(button?.textContent).toContain('Notes')
    expect(button?.textContent).toContain('4')

    button!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await nextTick()
    expect(routerPushSpy).toHaveBeenCalledWith({ query: { category: 'Notes' } })
  })

  it('renders a RouterLink to "/" for site title and non-interactive text for scrolled post title in YunNavMenuTitle', async () => {
    const container = mountComponent(YunNavMenuTitle)
    const link = container.querySelector('a.nav-menu-site-title')
    expect(link).not.toBeNull()
    expect(link?.getAttribute('href')).toBe('/')
    expect(link?.textContent?.trim()).toBe('Valaxy Site')

    yunAppState.ref.scrollY = 300
    await nextTick()
    expect(container.querySelector('a.nav-menu-site-title')).toBeNull()
    const postTitle = container.querySelector('.nav-menu-post-title')
    expect(postTitle).not.toBeNull()
    expect(postTitle?.textContent).toContain('Hello Post')
  })

  it('wraps the cover img in a native button inside figure and binds LightGallery selector to .va-photo-trigger', () => {
    const container = mountComponent(VAGallery, {
      photos: [
        { src: '/img/1.jpg', caption: 'Sunset', desc: 'Golden hour' },
      ],
    })
    expect(lightGallerySettings.value).toEqual({ selector: '.va-photo-trigger' })

    const figure = container.querySelector('figure.va-photo-list-item')
    const button = figure?.querySelector('button.va-photo-trigger[type="button"]')
    const img = button?.querySelector('img.va-photo-list-cover')
    const caption = figure?.querySelector('figcaption')

    expect(figure).not.toBeNull()
    expect(button).not.toBeNull()
    expect(img).not.toBeNull()
    expect(caption?.textContent?.trim()).toBe('Sunset')
    expect(button?.getAttribute('data-src')).toBe('/img/1.jpg')
    expect(button?.getAttribute('data-sub-html')).toBe('<h4>Sunset</h4><p>Golden hour</p>')
    expect(button?.getAttribute('aria-label')).toBe('Sunset')
  })

  it('falls back to desc or src for button aria-label when caption is missing in VAPhoto', () => {
    const container = mountComponent(VAPhoto, {
      photo: { src: '/img/2.jpg', caption: '', desc: 'Mountain view' },
    })
    const button = container.querySelector('button.va-photo-trigger')
    expect(button?.getAttribute('aria-label')).toBe('Mountain view')
  })
})
