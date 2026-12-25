// @vitest-environment jsdom
import type { App } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, createSSRApp, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import YunSay from '../../packages/valaxy-theme-yun/components/YunSay.vue'

interface SayConfig {
  enable: boolean
  api: string
  hitokoto: {
    enable: boolean
    api: string
  }
}

const themeConfigRef = ref<{ say?: Partial<SayConfig> & { hitokoto?: Partial<SayConfig['hitokoto']> } }>({
  say: {
    enable: true,
    api: '',
    hitokoto: {
      enable: true,
      api: 'https://v1.hitokoto.cn',
    },
  },
})

vi.mock('../../packages/valaxy-theme-yun/composables', () => ({
  useThemeConfig: () => themeConfigRef,
}))

async function flushPromises() {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('valaxy-theme-yun YunSay', () => {
  let mountedApp: App | null = null
  let container: HTMLDivElement | null = null

  function mountComponent() {
    container = document.createElement('div')
    document.body.append(container)
    mountedApp = createApp(YunSay)
    mountedApp.mount(container)
    return container
  }

  beforeEach(() => {
    themeConfigRef.value = {
      say: {
        enable: true,
        api: '',
        hitokoto: {
          enable: true,
          api: 'https://v1.hitokoto.cn',
        },
      },
    }
  })

  afterEach(() => {
    mountedApp?.unmount()
    mountedApp = null
    container?.remove()
    container = null
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('does not render or fetch when say.enable is false even with inherited hitokoto provider', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    themeConfigRef.value = {
      say: {
        enable: false,
        api: '',
        hitokoto: {
          enable: true,
          api: 'https://v1.hitokoto.cn',
        },
      },
    }

    const root = mountComponent()
    await flushPromises()

    expect(root.querySelector('.say')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fetches and renders hitokoto quote by default', async () => {
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      status: 200,
      json: async () => ({
        hitokoto: 'Hello Hitokoto',
        from_who: 'Alice',
        from: 'Book',
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const root = mountComponent()
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://v1.hitokoto.cn')
    expect(root.querySelector('.say-content')?.textContent).toBe('Hello Hitokoto')
    expect(root.querySelector('.say-author')?.textContent?.trim()).toBe('Alice')
    expect(root.querySelector('.say-from')?.textContent).toBe('Book')
  })

  it('uses only custom local JSON endpoint and clears author/from when switching to string quotes', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/say-objects.json') {
        return {
          ok: true,
          status: 200,
          json: async () => [{ content: 'Object quote', author: 'Bob', from: 'Notes' }],
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ['String quote'],
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    themeConfigRef.value = {
      say: {
        enable: true,
        api: '/say-objects.json',
        hitokoto: {
          enable: false,
          api: 'https://v1.hitokoto.cn',
        },
      },
    }

    const root = mountComponent()
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/say-objects.json')
    expect(root.querySelector('.say-content')?.textContent).toBe('Object quote')
    expect(root.querySelector('.say-author')?.textContent?.trim()).toBe('Bob')
    expect(root.querySelector('.say-from')?.textContent).toBe('Notes')

    themeConfigRef.value = {
      say: {
        enable: true,
        api: '/say-strings.json',
        hitokoto: {
          enable: false,
          api: 'https://v1.hitokoto.cn',
        },
      },
    }
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/say-strings.json')
    expect(root.querySelector('.say-content')?.textContent).toBe('String quote')
    expect(root.querySelector('.say-author')).toBeNull()
    expect(root.querySelector('.say-from')).toBeNull()
  })

  it('catches malformed JSON without unhandled rejection', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON')
      },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const root = mountComponent()
    await flushPromises()

    expect(errorSpy).toHaveBeenCalledWith('Unexpected token < in JSON')
    expect(root.querySelector('.say-content')).toBeNull()
  })

  it('handles empty arrays and invalid non-array payloads safely', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let payload: unknown = []
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload,
    }))
    vi.stubGlobal('fetch', fetchMock)

    themeConfigRef.value = {
      say: {
        enable: true,
        api: '/empty.json',
        hitokoto: { enable: false, api: '' },
      },
    }

    const root = mountComponent()
    await flushPromises()
    expect(root.querySelector('.say-content')).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()

    payload = { not: 'an array' }
    themeConfigRef.value = {
      say: {
        enable: true,
        api: '/invalid.json',
        hitokoto: { enable: false, api: '' },
      },
    }
    await flushPromises()
    expect(root.querySelector('.say-content')).toBeNull()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('discards stale responses when provider switches or say is disabled while pending', async () => {
    const staleHitokoto = createDeferred<{ ok: boolean, status: number, json: () => Promise<unknown> }>()
    const fetchMock = vi.fn((url: string) => {
      if (url === 'https://v1.hitokoto.cn')
        return staleHitokoto.promise
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ['Local quote'],
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const root = mountComponent()
    await nextTick()

    themeConfigRef.value = {
      say: {
        enable: true,
        api: '/say.json',
        hitokoto: { enable: false, api: '' },
      },
    }
    await flushPromises()
    expect(root.querySelector('.say-content')?.textContent).toBe('Local quote')

    staleHitokoto.resolve({
      ok: true,
      status: 200,
      json: async () => ({ hitokoto: 'Stale Hitokoto', from_who: 'Old', from: 'Source' }),
    })
    await flushPromises()
    expect(root.querySelector('.say-content')?.textContent).toBe('Local quote')
    expect(root.querySelector('.say-author')).toBeNull()

    const pendingLocal = createDeferred<{ ok: boolean, status: number, json: () => Promise<unknown> }>()
    fetchMock.mockReturnValueOnce(pendingLocal.promise)

    themeConfigRef.value = {
      say: {
        enable: true,
        api: '/say-2.json',
        hitokoto: { enable: false, api: '' },
      },
    }
    await nextTick()

    themeConfigRef.value = {
      say: {
        enable: false,
        api: '/say-2.json',
        hitokoto: { enable: false, api: '' },
      },
    }
    await flushPromises()
    expect(root.querySelector('.say')).toBeNull()

    pendingLocal.resolve({
      ok: true,
      status: 200,
      json: async () => ['Should stay hidden'],
    })
    await flushPromises()
    expect(root.querySelector('.say')).toBeNull()
  })

  it('skips refetch when unused say.api changes under hitokoto and aborts cleanly on unmount', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let capturedSignal: AbortSignal | undefined
    const pending = createDeferred<{ ok: boolean, status: number, json: () => Promise<unknown> }>()

    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? undefined
      if (fetchMock.mock.calls.length === 1) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ hitokoto: 'Initial Hitokoto', from_who: 'Alice', from: 'Book' }),
        })
      }
      return pending.promise
    })
    vi.stubGlobal('fetch', fetchMock)

    const root = mountComponent()
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(root.querySelector('.say-content')?.textContent).toBe('Initial Hitokoto')

    // Changing unused say.api while hitokoto.enable is true should not refetch
    themeConfigRef.value = {
      say: {
        enable: true,
        api: '/unused.json',
        hitokoto: {
          enable: true,
          api: 'https://v1.hitokoto.cn',
        },
      },
    }
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Changing the active provider starts a new request that aborts cleanly on unmount
    themeConfigRef.value = {
      say: {
        enable: true,
        api: '/local.json',
        hitokoto: {
          enable: false,
          api: 'https://v1.hitokoto.cn',
        },
      },
    }
    await nextTick()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(capturedSignal?.aborted).toBe(false)

    mountedApp?.unmount()
    mountedApp = null
    expect(capturedSignal?.aborted).toBe(true)

    pending.reject({ name: 'AbortError', message: 'Aborted' })
    await flushPromises()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('clears stale quote when switching to a provider that fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetchMock = vi.fn(async (url: string) => {
      if (url === 'https://v1.hitokoto.cn') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            hitokoto: 'Old Hitokoto',
            from_who: 'Alice',
            from: 'Book',
          }),
        }
      }
      return {
        ok: false,
        status: 500,
        json: async () => ({}),
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    const root = mountComponent()
    await flushPromises()
    expect(root.querySelector('.say-content')?.textContent).toBe('Old Hitokoto')
    expect(root.querySelector('.say-author')?.textContent?.trim()).toBe('Alice')
    expect(root.querySelector('.say-from')?.textContent).toBe('Book')

    themeConfigRef.value = {
      say: {
        enable: true,
        api: '/broken.json',
        hitokoto: {
          enable: false,
          api: 'https://v1.hitokoto.cn',
        },
      },
    }
    await flushPromises()

    expect(errorSpy).toHaveBeenCalledWith('/broken.json, HTTP error, status = 500')
    expect(root.querySelector('.say-content')).toBeNull()
    expect(root.querySelector('.say-author')).toBeNull()
    expect(root.querySelector('.say-from')).toBeNull()
  })

  it('does not call fetch during SSR', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await renderToString(createSSRApp(YunSay))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
