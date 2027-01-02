import type { PageData, ValaxyConfig } from '../../packages/valaxy/types'
import { describe, expect, it, vi } from 'vitest'
import { computed, createSSRApp, defineComponent, h, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { renderToString } from 'vue/server-renderer'
import { dataSymbol } from '../../packages/valaxy/client/symbols'
import { mergeFrontmatterDefaults } from '../../packages/valaxy/client/utils/frontmatter'

const mockSiteConfig = ref<Record<string, any>>({
  url: 'https://example.com/',
  description: 'Site description',
  frontmatter: {
    time_warning: 180 * 86400000,
    comment: true,
    password: 'secret-global-password',
    gallery_password: 'secret-gallery-password',
  },
})

vi.mock('../../packages/valaxy/client/config', () => ({
  dataSymbol,
  valaxyConfigRef: computed(() => ({ siteConfig: mockSiteConfig.value })),
  useSiteConfig: () => mockSiteConfig,
}))
vi.mock('../../packages/valaxy/client/composables/locale', () => ({
  useValaxyI18n: () => ({ $t: (v: unknown) => v, $tO: (v: unknown) => v }),
}))

const { initData } = await import('../../packages/valaxy/client/app/data')
const { useFrontmatter } = await import('../../packages/valaxy/client/composables/common')
const { usePageSeo } = await import('../../packages/valaxy/client/composables/app/usePageSeo')

describe('lazy frontmatter defaults and reactive pageData SEO', () => {
  it('merges defaults lazily, honors falsy overrides, and strips sensitive default keys', () => {
    const merged = mergeFrontmatterDefaults(
      { time_warning: 1000, comment: true, password: 'secret', gallery_password: 'secret2' },
      { title: 'Post', comment: false, time_warning: undefined },
    )
    expect(merged).toEqual({
      time_warning: 1000,
      comment: false,
      title: 'Post',
    })
    expect(merged).not.toHaveProperty('password')
    expect(merged).not.toHaveProperty('gallery_password')
  })

  it('merges siteConfig.frontmatter defaults in useFrontmatter and initData and reacts to pageData updates', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/posts/demo',
          component: defineComponent({ render: () => h('div') }),
          meta: { frontmatter: { title: 'Demo', comment: false } },
        },
      ],
    })
    await router.push('/posts/demo')
    await router.isReady()

    const valaxyConfig = computed(() => ({ siteConfig: mockSiteConfig.value }) as unknown as ValaxyConfig)
    const data = initData(router, valaxyConfig)

    expect(data.frontmatter.value.time_warning).toBe(180 * 86400000)
    expect(data.frontmatter.value.comment).toBe(false)
    expect(data.frontmatter.value.title).toBe('Demo')
    expect(data.frontmatter.value).not.toHaveProperty('password')
    expect(data.frontmatter.value).not.toHaveProperty('gallery_password')

    let fmRef!: ReturnType<typeof useFrontmatter>
    let seoDescRef!: ReturnType<typeof usePageSeo>['description']

    const App = defineComponent({
      setup() {
        fmRef = useFrontmatter()
        seoDescRef = usePageSeo().description
        return () => h('div', seoDescRef.value)
      },
    })

    const app = createSSRApp(App)
    app.use(router)
    app.provide(dataSymbol, data)
    await renderToString(app)

    expect(fmRef.value.time_warning).toBe(180 * 86400000)
    expect(fmRef.value.comment).toBe(false)
    expect(fmRef.value).not.toHaveProperty('password')
    expect(seoDescRef.value).toBe('Site description')

    // Simulate lazy Markdown component attaching pageData and merging page-only frontmatter
    Object.assign(router.currentRoute.value.meta.frontmatter, { projects: { a: { title: 'A' } } })
    ;(router.currentRoute.value as unknown as { data: PageData }).data = {
      relativePath: 'pages/posts/demo.md',
      title: 'Demo',
      description: '',
      seoDescription: 'Generated page summary.',
      headers: [],
      frontmatter: { title: 'Demo', projects: { a: { title: 'A' } } } as any,
    }
    data._notifyPageData?.()

    expect(seoDescRef.value).toBe('Generated page summary.')
    expect(fmRef.value.projects).toEqual({ a: { title: 'A' } })
  })
})
