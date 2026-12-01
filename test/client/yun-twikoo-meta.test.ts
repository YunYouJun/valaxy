// @vitest-environment jsdom
import type { App } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'

const state = vi.hoisted(() => ({
  addons: {} as Record<string, any>,
  visitors: { value: undefined as number | undefined },
}))

vi.mock('valaxy', () => ({
  useRuntimeConfig: () => ({ value: { addons: state.addons } }),
  getAddonModule: (addon: unknown) => addon,
  isEmptyAddon: (addon: any) => addon?.name === 'virtual:valaxy-addons:empty',
}))

vi.mock('valaxy-addon-twikoo', () => ({
  name: 'valaxy-addon-twikoo',
  useTwikooVisitors: () => state.visitors,
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

describe('yun twikoo meta', () => {
  let app: App | undefined
  let root: HTMLElement

  beforeEach(() => {
    state.addons = {}
    state.visitors = { value: undefined }
    root = document.createElement('div')
    document.body.append(root)
  })

  afterEach(() => {
    app?.unmount()
    app = undefined
    root.remove()
  })

  async function mount() {
    const YunTwikooMeta = (await import('../../packages/valaxy-theme-yun/components/third/YunTwikooMeta.vue')).default
    app = createApp(YunTwikooMeta)
    app.mount(root)
    await nextTick()
  }

  it('shows the visitors count when enabled', async () => {
    state.visitors.value = 42
    state.addons['valaxy-addon-twikoo'] = { options: { envId: 'env', visitors: true } }

    await mount()

    expect(root.querySelector('.twikoo-visitors-count')?.textContent).toBe('42')
    expect(root.querySelector('[title="post.pageview_count"]')).not.toBeNull()
  })

  it('renders nothing unless the visitors option is enabled', async () => {
    state.visitors.value = 42
    state.addons['valaxy-addon-twikoo'] = { options: { envId: 'env' } }

    await mount()

    expect(root.querySelector('.twikoo-visitors-count')).toBeNull()
  })

  it('hides the counter when visitors is enabled without an environment', async () => {
    state.addons['valaxy-addon-twikoo'] = { options: { visitors: true, envId: '' } }

    await mount()

    expect(root.querySelector('[title="post.pageview_count"]')).toBeNull()
  })

  it('ignores a non-object addon config', async () => {
    state.addons['valaxy-addon-twikoo'] = true

    await mount()

    expect(root.querySelector('.twikoo-visitors-count')).toBeNull()
  })
})
