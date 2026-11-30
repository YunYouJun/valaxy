// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getTwikooVisitorsCount,
  isTwikooLocalHost,
  loadTwikooScript,
} from '../../packages/valaxy-addon-twikoo/client/visitors'

vi.mock('valaxy', () => ({
  useSiteConfig: () => ({ value: { cdn: { prefix: 'https://cdn.example.com/' } } }),
}))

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
    delete (window as any).twikoo
    vi.restoreAllMocks()
  })

  it('detects local preview hosts like Twikoo does', () => {
    expect(isTwikooLocalHost('localhost')).toBe(true)
    expect(isTwikooLocalHost('127.0.0.1')).toBe(true)
    expect(isTwikooLocalHost('0.0.0.0')).toBe(true)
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
      { envId: 'https://twikoo.example.com', region: 'ap-shanghai' },
      { path: '/posts/hello', scriptSrc: 'https://cdn.example.com/twikoo@latest/count/twikoo.all.min.js' },
    )

    expect(getVisitorsCount).toHaveBeenCalledWith({
      envId: 'https://twikoo.example.com',
      region: 'ap-shanghai',
      path: '/posts/hello',
      title: 'Post title',
    })
    expect(count).toBe(42)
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
