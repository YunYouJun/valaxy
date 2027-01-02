import { describe, expect, it } from 'vitest'
import { createMarkdownRenderer } from '../packages/valaxy/node/plugins/markdown'
import { highlight } from '../packages/valaxy/node/plugins/markdown/plugins/highlight'
import { defaultCodeTheme } from '../packages/valaxy/node/plugins/markdown/setup'

function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(rgb: [number, number, number]): number {
  return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2])
}

function hexToRgb(hex: string): [number, number, number] {
  const cleaned = hex.replace('#', '').slice(0, 6)
  return [
    Number.parseInt(cleaned.slice(0, 2), 16),
    Number.parseInt(cleaned.slice(2, 4), 16),
    Number.parseInt(cleaned.slice(4, 6), 16),
  ]
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(hexToRgb(fgHex))
  const l2 = relativeLuminance(hexToRgb(bgHex))
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

describe('a11y contrast defaults', () => {
  it('uses WCAG AA-compliant high-contrast Shiki themes by default', async () => {
    expect(defaultCodeTheme).toEqual({
      light: 'github-light-high-contrast',
      dark: 'github-dark-high-contrast',
    })

    const [render, dispose] = await highlight(defaultCodeTheme, {})
    try {
      const sample = [
        '// Comment line',
        'import { defineValaxyConfig } from "valaxy"',
        'export default defineValaxyConfig({ theme: "yun", count: 42, enabled: true })',
      ].join('\n')
      const html = await render(sample, 'ts', '')

      const lightColors = [...html.matchAll(/--shiki-light:(#[0-9a-fA-F]{6})/g)].map(m => m[1])
      const darkColors = [...html.matchAll(/--shiki-dark:(#[0-9a-fA-F]{6})/g)].map(m => m[1])

      expect(lightColors.length).toBeGreaterThan(0)
      expect(darkColors.length).toBeGreaterThan(0)

      for (const color of new Set(lightColors)) {
        expect(contrastRatio(color, '#f9f9f9'), `light ${color} on #f9f9f9`).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(color, '#eaebee'), `light ${color} on #eaebee`).toBeGreaterThanOrEqual(4.5)
      }

      for (const color of new Set(darkColors)) {
        expect(contrastRatio(color, '#161618'), `dark ${color} on #161618`).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(color, '#161820'), `dark ${color} on #161820`).toBeGreaterThanOrEqual(4.5)
      }
    }
    finally {
      dispose()
    }
  })

  it('preserves custom user markdown.theme overrides', async () => {
    let dispose: (() => void) | undefined
    const md = await createMarkdownRenderer(
      {
        config: {
          markdown: {
            theme: { light: 'vitesse-light', dark: 'vitesse-dark' },
          },
          siteConfig: {},
        },
      } as any,
      '/',
      (fn) => { dispose = fn },
    )
    try {
      const html = await md.renderAsync('```ts\nconst answer = 42\n```')
      expect(html).toContain('shiki-themes vitesse-light vitesse-dark')
      expect(html).not.toContain('github-light-high-contrast')
    }
    finally {
      dispose?.()
    }
  })
})
