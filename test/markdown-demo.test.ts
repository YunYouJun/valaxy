import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { demoPlugin } from '../packages/valaxy/node/plugins/markdown/plugins/demo'
import { createMarkdownEngine } from '../packages/valaxy/node/plugins/markdown/renderer'

const file = fileURLToPath(new URL('../docs/components/DemoCounter.vue', import.meta.url))
const block = '```demo\nDemoCounter\n```'

describe('markdown demos', () => {
  it('passes source to the async Vue highlighter and tracks the registered file', async () => {
    const md = createMarkdownEngine({
      highlight: async (code, lang) => {
        expect(lang).toBe('vue')
        expect(code).toContain('const count = ref(0)')
        return 'highlighted'
      },
    })
    demoPlugin(md, () => ({ DemoCounter: { from: file } }))
    const env = { demoFiles: [] }
    const html = await md.renderAsync(block, env)
    expect(html).toContain('<ValaxyDemo name="DemoCounter"><DemoCounter /><template #source>')
    expect(html).toContain('highlighted')
    expect(env.demoFiles).toEqual([file])
  })

  it('omits demos in non-page renderers and preserves ordinary fences', async () => {
    const md = createMarkdownEngine()
    demoPlugin(md)
    expect(await md.renderAsync(block)).toBe('')
    expect(await md.renderAsync('```vue\n<DemoCounter />\n```')).toContain('&lt;DemoCounter /&gt;')
  })

  it('rejects unresolved names and arbitrary paths with page context', async () => {
    const md = createMarkdownEngine()
    demoPlugin(md, () => ({}))
    await expect(md.renderAsync(`# Title\n\n${block}`, { id: 'article.md' })).rejects.toThrow('[demo-missing] article.md:3')
    await expect(md.renderAsync(block.replace('DemoCounter', '../Test.vue'))).rejects.toThrow('[demo-invalid]')
  })
})
