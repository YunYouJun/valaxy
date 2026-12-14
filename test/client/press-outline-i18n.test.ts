// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { useLocale } from '../../packages/valaxy/client/composables/locale'
import { valaxyConfigSymbol } from '../../packages/valaxy/client/symbols'
import { runContentUpdated } from '../../packages/valaxy/client/utils/content'

vi.mock('vue-router', () => ({
  useRoute: () => ({ meta: { frontmatter: {} } }),
}))

vi.mock('@valaxyjs/utils', async () => {
  const actual = await vi.importActual<typeof import('@valaxyjs/utils')>('@valaxyjs/utils')
  return {
    ...actual,
    // jsdom's nwsapi returns empty for `el.querySelectorAll('.markdown-body :where(...)')`;
    // keep the real resolveHeaders/serializeHeader/filterOutlineHeadersByLocale logic.
    getHeaders(options: { range?: any, selector?: string, filter?: (el: Element) => boolean } = {}) {
      const mdBodySelector = options.selector || '.markdown-body'
      const markdownBody = [...document.querySelectorAll(mdBodySelector)].at(-1)
      if (!markdownBody)
        return []
      const elements = [...markdownBody.querySelectorAll('h1, h2, h3, h4, h5, h6')]
        .filter(el => (options.filter ? options.filter(el) : true))
        .map(el => ({
          element: el as HTMLHeadElement,
          title: actual.serializeHeader(el),
          link: `#${el.id}`,
          level: Number(el.tagName[1]),
          lang: (el as HTMLElement).lang,
        }))
      return actual.resolveHeaders(elements, options.range)
    },
  }
})

const mockThemeConfig = ref({ outline: [2, 3] })
const mockRuntimeConfig = ref({
  addons: {},
  redirects: { useVueRouter: true, redirectRoutes: [] },
  cssI18n: {
    enable: true,
    languages: ['en', 'zh-CN'],
  },
})

vi.mock('../../packages/valaxy/client/config', () => ({
  useThemeConfig: () => computed(() => mockThemeConfig.value),
  useRuntimeConfig: () => computed(() => mockRuntimeConfig.value),
}))

const { useOutline } = await import('../../packages/valaxy/client/composables/outline/headers')

function mountOutlineProbe(cssI18nEnable: boolean, initialLocale = 'en', triggerContentUpdated = true) {
  mockRuntimeConfig.value = {
    addons: {},
    redirects: { useVueRouter: true, redirectRoutes: [] },
    cssI18n: {
      enable: cssI18nEnable,
      languages: cssI18nEnable ? ['en', 'zh-CN'] : [],
    },
  }

  const i18n = createI18n({
    legacy: false,
    locale: initialLocale,
    messages: { 'en': {}, 'zh-CN': {}, 'fr': {} },
  })

  let exposedHeaders!: ReturnType<typeof useOutline>['headers']

  const Probe = defineComponent({
    setup() {
      const { headers } = useOutline()
      exposedHeaders = headers
      return () => h('div')
    },
  })

  const host = document.createElement('div')
  document.body.appendChild(host)

  const app = createApp(Probe)
  app.use(i18n)
  app.mount(host)
  if (triggerContentUpdated)
    runContentUpdated()

  return {
    headers: exposedHeaders,
    i18n,
    cleanup() {
      app.unmount()
      host.remove()
    },
  }
}

describe('useOutline unified CSS i18n filtering', () => {
  beforeEach(() => {
    vi.stubEnv('SSR', false)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('filters hidden language containers reactively and preserves unmarked foreign-language headings', async () => {
    const mdBody = document.createElement('div')
    mdBody.className = 'markdown-body'
    mdBody.innerHTML = `
      <div lang="en" data-valaxy-i18n><h2 id="en-title">English Title</h2></div>
      <div lang="zh-CN" data-valaxy-i18n><h2 id="zh-title">中文标题</h2></div>
      <div lang="fr"><h2 id="fr-title">Titre français</h2></div>
      <h2 id="shared-title">Shared Title</h2>
    `
    document.body.appendChild(mdBody)

    const probe = mountOutlineProbe(true, 'en')
    await nextTick()

    expect(probe.headers.value.map(h => h.link)).toEqual(['#en-title', '#fr-title', '#shared-title'])

    probe.i18n.global.locale.value = 'zh-CN'
    await nextTick()
    expect(probe.headers.value.map(h => h.link)).toEqual(['#zh-title', '#fr-title', '#shared-title'])

    probe.cleanup()
    mdBody.remove()
  })

  it('skips locale filtering when runtimeConfig.cssI18n.enable is false', async () => {
    const mdBody = document.createElement('div')
    mdBody.className = 'markdown-body'
    mdBody.innerHTML = `
      <div lang="en"><h2 id="en-title">English Title</h2></div>
      <div lang="zh-CN"><h2 id="zh-title">中文标题</h2></div>
    `
    document.body.appendChild(mdBody)

    const probe = mountOutlineProbe(false, 'en')
    await nextTick()

    expect(probe.headers.value.map(h => h.link)).toEqual(['#en-title', '#zh-title'])

    probe.cleanup()
    mdBody.remove()
  })

  it('populates headers immediately on mount when a locale switch mounts the outline after content already rendered', async () => {
    const mdBody = document.createElement('div')
    mdBody.className = 'markdown-body'
    mdBody.innerHTML = `
      <div lang="zh-CN" data-valaxy-i18n><h2 id="zh-only">仅中文标题</h2></div>
    `
    document.body.appendChild(mdBody)

    // Mount directly in zh-CN WITHOUT calling runContentUpdated() to simulate
    // YunLayoutRight mounting YunAside after a CSS-only locale switch.
    const probe = mountOutlineProbe(true, 'zh-CN', false)
    await nextTick()

    expect(probe.headers.value.map(h => h.link)).toEqual(['#zh-only'])

    probe.cleanup()
    mdBody.remove()
  })

  it('useLocale toggleLocales stays on configured site languages instead of cycling seeded core locales', async () => {
    localStorage.removeItem('valaxy-locale')
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { 'en': {}, 'zh-CN': {} },
    })

    const singleLangConfig = ref({
      siteConfig: { lang: 'en', languages: ['en'] },
      theme: 'yun',
      themeConfig: { pkg: { name: '', version: '' } },
      runtimeConfig: {
        addons: {},
        redirects: { useVueRouter: true, redirectRoutes: [] },
        cssI18n: { enable: false, languages: [] },
      },
    } as any)

    let toggleFn!: () => void
    const Probe = defineComponent({
      setup() {
        const { toggleLocales } = useLocale()
        toggleFn = toggleLocales
        return () => h('div')
      },
    })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(Probe)
    app.use(i18n)
    app.provide(valaxyConfigSymbol, singleLangConfig as any)
    app.mount(host)

    toggleFn()
    await nextTick()

    expect(i18n.global.locale.value).toBe('en')
    expect(localStorage.getItem('valaxy-locale')).toBe('en')

    app.unmount()
    host.remove()
    localStorage.removeItem('valaxy-locale')
  })
})
