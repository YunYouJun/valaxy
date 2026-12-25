import { describe, expect, it } from 'vitest'
import { defineThemeConfig } from '../packages/valaxy-theme-yun/node/config'

describe('valaxy-theme-yun defineThemeConfig say overload', () => {
  it('accepts disabled say shorthand and rejects incomplete enabled say', () => {
    const disabled = defineThemeConfig({ say: { enable: false } })
    expect(disabled).toEqual({ say: { enable: false } })

    const disabledWithHitokoto = defineThemeConfig({
      say: {
        enable: false,
        hitokoto: { enable: false },
      },
    })
    expect(disabledWithHitokoto).toEqual({
      say: {
        enable: false,
        hitokoto: { enable: false },
      },
    })

    // @ts-expect-error hitokoto is required when say.enable is true to prevent silently inheriting hitokoto.enable: true
    const invalidEnabled = defineThemeConfig({ say: { enable: true, api: '/say.json' } })
    expect(invalidEnabled).toBeDefined()
  })
})
