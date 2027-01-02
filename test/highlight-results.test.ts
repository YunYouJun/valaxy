import { expect, it, vi } from 'vitest'
import { highlight } from '../packages/valaxy/node/plugins/markdown/plugins/highlight'

it('reuses identical signatures, retaining language and line highlight distinctions', async () => {
  const tokenize = vi.fn()
  const [render, dispose] = await highlight('github-light', {
    highlightCache: true,
    shikiSetup(shiki) {
      const original = shiki.codeToHtml.bind(shiki)
      shiki.codeToHtml = (...args) => {
        tokenize()
        return original(...args)
      }
    },
  })
  try {
    const source = 'const value = {{ value }}'
    const first = await render(source, 'ts', '')
    expect(await render(source, 'ts', '')).toBe(first)
    expect(tokenize).toHaveBeenCalledTimes(1)
    expect(await render(source, 'ts', '{1}')).toContain('highlighted')
    expect(await render(source, 'ts-vue', '')).not.toContain('v-pre')
    expect(tokenize).toHaveBeenCalledTimes(3)
  }
  finally { dispose() }
})

it('keeps custom transformer side effects uncached by default', async () => {
  const transform = vi.fn((code: string) => code)
  const [render, dispose] = await highlight('github-light', { codeTransformers: [{ postprocess: transform }] })
  try {
    await render('const value = 1', 'ts', '')
    await render('const value = 1', 'ts', '')
    expect(transform).toHaveBeenCalledTimes(2)
  }
  finally { dispose() }
})

it('preserves tabindex="0" on <pre> and allows userTransformers to override it', async () => {
  const [renderDefault, disposeDefault] = await highlight('github-light', {})
  try {
    const html = await renderDefault('const value = 1', 'ts', '')
    expect(html).toMatch(/<pre[^>]*\stabindex="0"/)
    expect(html).not.toMatch(/<pre[^>]*\sstyle=/)
    expect(html).not.toMatch(/<pre[^>]*\srole="region"/)
    expect(html).not.toMatch(/<pre[^>]*\saria-label=/)
  }
  finally { disposeDefault() }

  const [renderCustom, disposeCustom] = await highlight('github-light', {
    codeTransformers: [
      {
        name: 'test:override-tabindex',
        pre(node) {
          node.properties.tabindex = '-1'
        },
      },
    ],
  })
  try {
    const html = await renderCustom('const value = 1', 'ts', '')
    expect(html).toMatch(/<pre[^>]*\stabindex="-1"/)
  }
  finally { disposeCustom() }

  const [renderRemoved, disposeRemoved] = await highlight('github-light', {
    codeTransformers: [
      {
        name: 'test:remove-tabindex',
        pre(node) {
          delete node.properties.tabindex
        },
      },
    ],
  })
  try {
    const html = await renderRemoved('const value = 1', 'ts', '')
    expect(html).not.toMatch(/<pre[^>]*\stabindex=/)
  }
  finally { disposeRemoved() }
})
