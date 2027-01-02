// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { load as loadYaml } from 'js-yaml'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import PressNav from '../../packages/valaxy-theme-press/components/PressNav.vue'
import PressNavScreen from '../../packages/valaxy-theme-press/components/PressNavScreen.vue'
import ValaxyPagination from '../../packages/valaxy/client/components/ValaxyPagination.vue'
import ValaxySkipLink from '../../packages/valaxy/client/components/ValaxySkipLink.vue'

const currentLocale = ref<'en' | 'zh-CN'>('en')
const isScreenOpen = ref(false)

const enMessages = loadYaml(
  readFileSync(resolve(__dirname, '../../packages/valaxy/client/locales/en.yml'), 'utf-8'),
) as Record<string, any>
const zhMessages = loadYaml(
  readFileSync(resolve(__dirname, '../../packages/valaxy/client/locales/zh-CN.yml'), 'utf-8'),
) as Record<string, any>
const pressEnMessages = loadYaml(
  readFileSync(resolve(__dirname, '../../packages/valaxy-theme-press/locales/en.yml'), 'utf-8'),
) as Record<string, any>
const pressZhMessages = loadYaml(
  readFileSync(resolve(__dirname, '../../packages/valaxy-theme-press/locales/zh-CN.yml'), 'utf-8'),
) as Record<string, any>

function resolveKey(obj: Record<string, any>, key: string): string | undefined {
  return key.split('.').reduce<any>((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), obj)
}

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => {
      const core = currentLocale.value === 'zh-CN' ? zhMessages : enMessages
      const press = currentLocale.value === 'zh-CN' ? pressZhMessages : pressEnMessages
      return resolveKey(core, key) ?? resolveKey(press, key) ?? key
    },
  }),
}))

vi.mock('@vueuse/core', () => ({
  useWindowScroll: () => ({ y: ref(0) }),
}))

vi.mock('valaxy', () => ({
  useSidebar: () => ({ hasSidebar: ref(false) }),
}))

vi.mock('../../packages/valaxy-theme-press/composables/nav', () => ({
  useNav: () => ({
    isScreenOpen,
    closeScreen: () => {
      isScreenOpen.value = false
    },
    toggleScreen: () => {
      isScreenOpen.value = !isScreenOpen.value
    },
  }),
}))

describe('accessibility skip link and landmarks', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    currentLocale.value = 'en'
    isScreenOpen.value = false
  })

  it('focuses #valaxy-main-content when ValaxySkipLink is activated', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    const main = document.createElement('main')
    main.id = 'valaxy-main-content'
    main.tabIndex = -1
    main.scrollIntoView = vi.fn()
    document.body.appendChild(main)

    const app = createApp(ValaxySkipLink)
    app.mount(container)
    try {
      const link = container.querySelector<HTMLAnchorElement>('a.valaxy-skip-link')
      expect(link).not.toBeNull()
      expect(link?.getAttribute('href')).toBe('#valaxy-main-content')
      expect(link?.textContent?.trim()).toBe('Skip to main content')

      link?.click()
      expect(document.activeElement).toBe(main)
      expect(main.scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
    }
    finally {
      app.unmount()
    }
  })

  it('falls back to the first <main> element when #valaxy-main-content is absent', () => {
    currentLocale.value = 'zh-CN'
    const container = document.createElement('div')
    document.body.appendChild(container)

    const fallbackMain = document.createElement('main')
    fallbackMain.scrollIntoView = vi.fn()
    document.body.appendChild(fallbackMain)

    const app = createApp(ValaxySkipLink)
    app.mount(container)
    try {
      const link = container.querySelector<HTMLAnchorElement>('a.valaxy-skip-link')
      expect(link?.textContent?.trim()).toBe('跳转到主要内容')

      link?.click()
      expect(fallbackMain.getAttribute('tabindex')).toBe('-1')
      expect(document.activeElement).toBe(fallbackMain)
    }
    finally {
      app.unmount()
    }
  })

  it('renders localized aria-label on ValaxyPagination nav in English and Chinese', () => {
    for (const [locale, expected] of [['en', 'Pagination'], ['zh-CN', '分页导航']] as const) {
      currentLocale.value = locale
      const container = document.createElement('div')
      document.body.appendChild(container)

      const app = createApp({
        render: () => h(ValaxyPagination, { curPage: 1, total: 20, pageSize: 10 }),
      })
      app.component('ClientOnly', { setup: (_, { slots }) => () => slots.default?.() })
      app.component('RouterLink', { props: ['to'], setup: (props, { slots, attrs }) => () => h('a', { ...attrs, href: props.to }, slots.default?.()) })
      app.mount(container)
      try {
        const nav = container.querySelector('nav.pagination')
        expect(nav).not.toBeNull()
        expect(nav?.getAttribute('aria-label')).toBe(expected)
      }
      finally {
        app.unmount()
        container.remove()
      }
    }
  })

  it('keeps PressNav banner landmark and nav label intact across closed and open mobile menu states', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)

    const app = createApp(PressNav)
    app.component('PressNavBar', {
      props: ['isScreenOpen'],
      setup: () => () => h('div', { class: 'pr-navbar' }, [
        h('button', { 'type': 'button', 'aria-controls': 'pr-NavScreen' }, 'Menu'),
      ]),
    })
    app.component('PressNavScreen', PressNavScreen)
    for (const name of ['PressNavScreenMenu', 'PressNavScreenTranslations', 'PressNavScreenAppearance', 'PressNavScreenSocialLinks'])
      app.component(name, { setup: () => () => h('div') })

    app.mount(container)
    try {
      const header = container.querySelector('header.press-nav')
      const nav = header?.querySelector('nav')
      const screen = container.querySelector('#pr-NavScreen')

      expect(header).not.toBeNull()
      expect(header?.getAttribute('role')).toBeNull()
      expect(nav?.getAttribute('aria-label')).toBe('Site navigation')
      expect(header?.querySelector('[role="dialog"]')).toBeNull()
      expect(screen?.getAttribute('role')).toBeNull()

      isScreenOpen.value = true
      await nextTick()

      const dialog = header?.querySelector('[role="dialog"]')
      expect(header?.getAttribute('role')).toBeNull()
      expect(nav?.getAttribute('aria-label')).toBe('Site navigation')
      expect(dialog).not.toBeNull()
      expect(dialog?.getAttribute('aria-modal')).toBe('true')
      expect(dialog?.getAttribute('aria-label')).toBe('Site navigation')
      expect(dialog?.querySelector('.pr-navbar')).not.toBeNull()
      expect(dialog?.querySelector('#pr-NavScreen')).toBe(screen)
      expect(screen?.getAttribute('role')).toBeNull()
    }
    finally {
      app.unmount()
    }
  })
})
