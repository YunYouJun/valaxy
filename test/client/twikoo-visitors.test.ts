// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://blog.example.test/"}
import type { App } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, defineComponent, h, nextTick, ref, Suspense } from 'vue'
import { createRouter, createWebHistory, RouterView, useRoute } from 'vue-router'
import { useTwikoo } from '../../packages/valaxy-addon-twikoo/client/twikoo'
import {
  getTwikooVisitorsCount,
  isTwikooLocalHost,
  loadTwikooScript,
  useTwikooVisitors,
} from '../../packages/valaxy-addon-twikoo/client/visitors'

vi.mock('valaxy', () => ({
  useFrontmatter: () => {
    const route = useRoute()
    return computed(() => route.meta.frontmatter)
  },
  usePostTitle: (post: { value: { title?: string } }) => computed(() => post.value?.title),
  useSiteConfig: () => ({ value: { cdn: { prefix: 'https://cdn.example.com/' } } }),
}))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ locale: ref('en') }) }))

let app: App | undefined
const scriptSrc = 'https://cdn.example.com/twikoo@latest/dist/twikoo.all.min.js'

function scriptOf(src: string) {
  return document.head.querySelector(`script[src="${src}"]`) as HTMLScriptElement | null
}

describe('twikoo visitors', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
    document.title = 'Post title'
    delete (window as any).twikoo
  })

  afterEach(() => {
    app?.unmount()
    app = undefined
    delete (window as any).twikoo
    vi.restoreAllMocks()
  })

  it('detects local preview hosts like Twikoo does', () => {
    expect(isTwikooLocalHost('localhost')).toBe(true)
    expect(isTwikooLocalHost('127.0.0.1')).toBe(true)
    expect(isTwikooLocalHost('0.0.0.0')).toBe(true)
    expect(isTwikooLocalHost(new URL('http://[::1]:4859').hostname)).toBe(true)
    expect(isTwikooLocalHost('blog.example.com')).toBe(false)
  })

  it('loads the script once and reuses the loaded global', async () => {
    const src = 'https://cdn.example.com/twikoo@latest/reuse/twikoo.all.min.js'
    const first = loadTwikooScript(src)
    const second = loadTwikooScript(src)
    const script = scriptOf(src)!
    expect(script).not.toBeNull()

    const api = { getVisitorsCount: vi.fn() }
    ;(window as any).twikoo = api
    script.dispatchEvent(new Event('load'))

    await expect(first).resolves.toBe(api)
    await expect(second).resolves.toBe(api)
    await expect(loadTwikooScript(src)).resolves.toBe(api)
    expect(document.head.querySelectorAll('script').length).toBe(1)
  })

  it('drops a failed script so the next mount can retry', async () => {
    const src = 'https://cdn.example.com/twikoo@latest/retry/twikoo.all.min.js'
    const first = loadTwikooScript(src)
    const failed = scriptOf(src)!
    failed.dispatchEvent(new Event('error'))

    await expect(first).resolves.toBeUndefined()
    expect(document.head.contains(failed)).toBe(false)

    const retry = loadTwikooScript(src)
    const retried = scriptOf(src)!
    expect(retried).not.toBe(failed)

    const api = { getVisitorsCount: vi.fn() }
    ;(window as any).twikoo = api
    retried.dispatchEvent(new Event('load'))
    await expect(retry).resolves.toBe(api)
  })

  it('reads the visitors count through the Twikoo API', async () => {
    const getVisitorsCount = vi.fn().mockResolvedValue({ time: 42 })
    ;(window as any).twikoo = { getVisitorsCount }

    const count = await getTwikooVisitorsCount(
      { envId: 'https://twikoo.example.com', region: 'ap-shanghai', funcName: 'blog-counter' },
      { path: '/posts/hello', scriptSrc: 'https://cdn.example.com/twikoo@latest/count/twikoo.all.min.js' },
    )

    expect(getVisitorsCount).toHaveBeenCalledWith({
      envId: 'https://twikoo.example.com',
      region: 'ap-shanghai',
      funcName: 'blog-counter',
      href: location.href,
      path: '/posts/hello',
      title: 'Post title',
    })
    expect(count).toBe(42)
  })

  it('shares a request across overlapping consumers and remounts, then counts a return visit', async () => {
    const key = ref(0)
    const options = computed(() => ({ envId: 'env', visitors: true, path: 'location.pathname' }))
    const Header = defineComponent({
      setup() {
        const count = useTwikooVisitors(options)
        return () => h('span', String(count.value ?? ''))
      },
    })
    const Post = defineComponent({ setup: () => () => h('div', [h(Header, { key: key.value }), h(Header)]) })
    const router = createRouter({
      history: createWebHistory(),
      routes: [
        { path: '/a', component: Post, meta: { frontmatter: { title: 'Article A' } } },
        { path: '/b', component: Post, meta: { frontmatter: { title: 'Article B' } } },
        { path: '/other', component: { render: () => null } },
      ],
    })
    await router.push('/a')
    const root = document.createElement('div')
    app = createApp(RouterView).use(router)
    app.mount(root)
    await nextTick()
    await router.push('/b')
    await nextTick()

    document.title = 'Article B'
    const getVisitorsCount = vi.fn().mockResolvedValue({ time: 7 })
    window.twikoo = { getVisitorsCount }
    scriptOf(scriptSrc)!.dispatchEvent(new Event('load'))
    await vi.waitFor(() => expect(root.textContent).toBe('77'))
    expect(getVisitorsCount.mock.calls.map(([{ path, title, href }]) => [path, title, new URL(href).pathname])).toEqual([
      ['/a', 'Article A', '/a'],
      ['/b', 'Article B', '/b'],
    ])

    await router.push('/b#section')
    key.value++
    await nextTick()
    await vi.waitFor(() => expect(root.textContent).toBe('77'))
    expect(getVisitorsCount).toHaveBeenCalledTimes(2)

    await router.push('/other')
    await router.push('/b')
    await vi.waitFor(() => expect(root.textContent).toBe('77'))
    expect(getVisitorsCount).toHaveBeenCalledTimes(3)
  })

  it('initializes a Suspense-delayed comment widget with the already-loaded SDK', async () => {
    const loading = loadTwikooScript(scriptSrc)
    const init = vi.fn()
    window.twikoo = { init }
    scriptOf(scriptSrc)!.dispatchEvent(new Event('load'))
    await loading

    let showWidget!: () => void
    const suspended = new Promise<void>((resolve) => {
      showWidget = resolve
    })
    const Widget = defineComponent({
      async setup() {
        useTwikoo(computed(() => ({ envId: 'env', el: '#lazy-thread' })))
        await suspended
        return () => h('div', { id: 'lazy-thread' })
      },
    })
    const router = createRouter({ history: createWebHistory(), routes: [{ path: '/post', component: Widget }] })
    await router.push('/post')
    const root = document.body.appendChild(document.createElement('div'))
    try {
      app = createApp({ render: () => h(Suspense, null, { default: () => h(Widget) }) }).use(router)
      app.mount(root)
      await nextTick()
      expect(init).not.toHaveBeenCalled()
      showWidget()
      await vi.waitFor(() => expect(init).toHaveBeenCalledTimes(1))
      expect(init).toHaveBeenCalledWith(expect.objectContaining({ el: '#lazy-thread', path: '/post' }))
      expect(document.scripts).toHaveLength(1)
    }
    finally {
      app?.unmount()
      app = undefined
      root.remove()
    }
  })

  it('retries a failed download first acquired by the comment widget', async () => {
    const options = computed(() => ({ envId: 'env' }))
    const Widget = defineComponent({
      setup() {
        useTwikoo(options)
        return () => h('div')
      },
    })
    const router = createRouter({ history: createWebHistory(), routes: [{ path: '/post', component: Widget }] })
    await router.push('/post')
    app = createApp(Widget).use(router)
    app.mount(document.createElement('div'))
    await nextTick()
    const failed = scriptOf(scriptSrc)!
    const pending = loadTwikooScript(scriptSrc)
    failed.dispatchEvent(new Event('error'))
    await expect(pending).resolves.toBeUndefined()
    expect(failed.isConnected).toBe(false)

    const retry = loadTwikooScript(scriptSrc)
    const script = scriptOf(scriptSrc)!
    expect(script).not.toBe(failed)
    app.unmount()
    app = undefined
    expect(script.isConnected).toBe(true)
    const api = { getVisitorsCount: vi.fn() }
    window.twikoo = api
    script.dispatchEvent(new Event('load'))
    await expect(retry).resolves.toBe(api)
  })

  it('returns nothing when the Twikoo visitors API is unavailable', async () => {
    ;(window as any).twikoo = { init: vi.fn() }

    const count = await getTwikooVisitorsCount(
      { envId: 'https://twikoo.example.com' },
      { path: '/posts/hello', scriptSrc: 'https://cdn.example.com/twikoo@latest/missing/twikoo.all.min.js' },
    )

    expect(count).toBeUndefined()
  })
})
