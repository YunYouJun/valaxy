// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, shallowRef } from 'vue'
import { createI18n } from 'vue-i18n'
import ValaxyLocalSearch from '../../packages/valaxy/client/components/ValaxyLocalSearch.vue'

const load = vi.hoisted(() => vi.fn())
vi.mock('../../packages/valaxy/client/composables/search/useLocalSearch', () => ({
  useLocalSearch: () => ({ results: shallowRef([]), loading: shallowRef(false), load }),
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))

describe('valaxyLocalSearch open & locale loading', () => {
  beforeEach(() => {
    load.mockClear()
  })

  it('loads the root index when a standalone modal mounts already open without vue-i18n', async () => {
    const container = document.createElement('div')
    const app = createApp(ValaxyLocalSearch, { open: true })
    app.mount(container)
    try {
      await nextTick()
      expect(load).toHaveBeenCalledTimes(1)
      expect(load).toHaveBeenCalledWith('root')
    }
    finally {
      app.unmount()
    }
  })

  it('loads the active vue-i18n locale and reloads when locale changes while open', async () => {
    const i18n = createI18n({
      legacy: false,
      locale: 'zh-CN',
      messages: { 'en': {}, 'zh-CN': {} },
    })
    const container = document.createElement('div')
    const app = createApp(ValaxyLocalSearch, { open: true })
    app.use(i18n)
    app.mount(container)
    try {
      await nextTick()
      expect(load).toHaveBeenNthCalledWith(1, 'zh-CN')

      i18n.global.locale.value = 'en'
      await nextTick()
      expect(load).toHaveBeenNthCalledWith(2, 'en')
    }
    finally {
      app.unmount()
    }
  })

  it('prefers explicit locale prop over vue-i18n locale', async () => {
    const i18n = createI18n({
      legacy: false,
      locale: 'zh-CN',
      messages: { 'en': {}, 'zh-CN': {} },
    })
    const container = document.createElement('div')
    const app = createApp(ValaxyLocalSearch, { open: true, locale: 'en' })
    app.use(i18n)
    app.mount(container)
    try {
      await nextTick()
      expect(load).toHaveBeenCalledTimes(1)
      expect(load).toHaveBeenCalledWith('en')
    }
    finally {
      app.unmount()
    }
  })
})
