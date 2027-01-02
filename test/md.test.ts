// import { resolve } from 'path'
import vue from '@vitejs/plugin-vue'
import { build } from 'vite'
import { describe, expect, it } from 'vitest'
import { parse } from 'vue/compiler-sfc'
import { resolveOptions } from '../packages/valaxy/node'
import { createMarkdownRenderer } from '../packages/valaxy/node/plugins/markdown'
import { createMarkdownBaseContext } from '../packages/valaxy/node/plugins/markdown/base'
import { createTransformMarkdown } from '../packages/valaxy/node/plugins/markdown/transform/markdown'
import { fixtureFolder } from './shared'

// const mdDir = resolve(__dirname, 'fixtures/markdown')

describe('md parse', async () => {
  const md = await createMarkdownRenderer()

  it('i18n:header', () => {
    const content = md.render('## Header {lang="en"}')
    const result = '<h2 lang="en" id="header" tabindex="-1">Header <a class="header-anchor" href="#header" aria-label="Permalink to &quot;Header {lang=&quot;en&quot;}&quot;">&ZeroWidthSpace;</a></h2>'
    expect(content.trim()).toEqual(result)
  })

  it('i18n:content', () => {
    const content = md.render('::: en\nContent\n:::')
    const result = '<div lang="en" data-valaxy-i18n>\n<p>Content</p>\n</div>'
    expect(content.trim()).toEqual(result)
  })

  it('skips language containers when features.cssI18n is false', async () => {
    const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
    options.config.features = {
      ...options.config.features,
      cssI18n: false,
    }
    const disabledMd = await createMarkdownRenderer(options)
    const content = disabledMd.render('::: en\nContent\n:::')
    expect(content).not.toContain('data-valaxy-i18n')
    expect(content).not.toContain('<div lang="en"')
    expect(content).toContain('::: en')
  })

  it('supports a third configured language and deduplicates container languages', async () => {
    const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
    options.config.siteConfig.languages = ['en', 'zh-CN', 'fr']
    options.config.markdown = {
      ...options.config.markdown,
      container: {
        languages: ['fr', 'ja'],
      },
    }
    const multiMd = await createMarkdownRenderer(options)
    const frContent = multiMd.render('::: fr\nBonjour\n:::')
    const jaContent = multiMd.render('::: ja\nこんにちは\n:::')

    expect(frContent.trim()).toBe('<div lang="fr" data-valaxy-i18n>\n<p>Bonjour</p>\n</div>')
    expect(jaContent.trim()).toBe('<div lang="ja" data-valaxy-i18n>\n<p>こんにちは</p>\n</div>')
  })

  it('preserves distinct-case fence spellings when configured in siteConfig and markdown.container', async () => {
    const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
    options.config.siteConfig.languages = ['zh-CN', 'en']
    options.config.markdown = {
      ...options.config.markdown,
      container: {
        languages: ['zh-cn'],
      },
    }
    const multiCaseMd = await createMarkdownRenderer(options)
    expect(multiCaseMd.render('::: zh-CN\n繁体/标准\n:::').trim()).toBe('<div lang="zh-CN" data-valaxy-i18n>\n<p>繁体/标准</p>\n</div>')
    expect(multiCaseMd.render('::: zh-cn\n小写\n:::').trim()).toBe('<div lang="zh-cn" data-valaxy-i18n>\n<p>小写</p>\n</div>')
  })
})

describe('standalone markdown renderer configuration', () => {
  it('applies the user markdownItSetup hook', async () => {
    const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
    options.config.markdown = {
      markdownItSetup(md) {
        md.renderer.rules.paragraph_open = () => '<p data-custom-renderer="true">'
      },
    }
    const md = await createMarkdownRenderer(options)

    expect(await md.renderAsync('Configured renderer')).toContain('<p data-custom-renderer="true">')
  })

  it('applies the user markdownSetup hook', async () => {
    const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
    options.config.markdown = {
      markdownSetup(md) {
        md.renderer.rules.paragraph_open = () => '<p data-modern-renderer="true">'
      },
    }
    const md = await createMarkdownRenderer(options)

    expect(await md.renderAsync('Configured renderer')).toContain('<p data-modern-renderer="true">')
  })

  it('awaits an async highlighter with MarkdownExit', async () => {
    const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
    options.config.markdown = {
      highlight: async code => `<pre class="async-highlight"><code>${code}</code></pre>`,
    }
    const md = await createMarkdownRenderer(options)

    const content = await md.renderAsync('```ts\nconst answer = 42\n```')

    expect(content).toContain('<pre class="async-highlight">')
    expect(content).toContain('const answer = 42')
    expect(content).not.toContain('valaxy-markdown-async')
  })

  it('awaits arbitrary async renderer rules', async () => {
    const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
    options.config.markdown = {
      markdownSetup(md) {
        md.renderer.rules.paragraph_open = async () => {
          await Promise.resolve()
          return '<p data-async-renderer="true">'
        }
      },
    }
    const md = await createMarkdownRenderer(options)

    const content = await md.renderAsync('Async renderer')

    expect(content).toContain('<p data-async-renderer="true">')
    expect(content).not.toContain('[object Promise]')
  })

  it('resolves absolute code snippets without an environment path', async () => {
    const md = await createMarkdownRenderer()
    const snippet = `${fixtureFolder.userRoot}/index.html`

    await expect(md.renderAsync(`<<< ${snippet}`)).resolves.toContain('/head.js')
  })
})

it('injects page data into the existing TypeScript setup block', async () => {
  const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
  const relativePath = 'posts/typed.md'
  const transform = createTransformMarkdown(options)
  const code = transform([
    '<template><p>{{ title }}</p></template>',
    '<script setup lang="ts">',
    'const title: string = "Hello"',
    '</script>',
  ].join('\n'), relativePath, {
    relativePath,
    title: 'Hello',
    description: '',
    headers: [],
    frontmatter: { title: 'Hello' },
  })

  const { descriptor, errors } = parse(code, { filename: relativePath })
  expect(errors).toEqual([])
  expect(descriptor.scriptSetup?.lang).toBe('ts')
  expect(descriptor.scriptSetup?.content).toContain('mergeFrontmatterDefaults(__valaxyConfig?.value?.siteConfig?.frontmatter, __routeFrontmatter)')
  expect(descriptor.scriptSetup?.content).toContain('provide(\'valaxy:frontmatter\', $frontmatter)')
  expect(descriptor.scriptSetup?.content).toContain('const title: string = "Hello"')
})

describe('markdown base paths', async () => {
  const base = createMarkdownBaseContext('/repo/')
  const md = await createMarkdownRenderer(undefined, base)

  it('prepends base to root-absolute page and public file links', () => {
    const content = md.render(`
[Guide](/guide/)

[PDF](/manual.pdf?download=1)

[PDF section](/manual.pdf#section)
    `)

    expect(content).toContain('href="/repo/guide/"')
    expect(content).toContain('href="/repo/manual.pdf?download=1"')
    expect(content).toContain('href="/repo/manual.pdf#section"')
  })

  it('uses the latest resolved base for every render', () => {
    base.value = '/version/latest/'
    expect(md.render('[Guide](/guide/)')).toContain('href="/version/latest/guide/"')
    base.value = '/repo/'
  })

  it('leaves external, relative, anchor, and raw HTML links unchanged', () => {
    const content = md.render(`
[External](https://example.com/guide/)

[Relative](./guide/)

[Anchor](#section)

<a href="/raw/">Raw HTML</a>
    `)

    expect(content).toContain('href="https://example.com/guide/"')
    expect(content).toContain('href="./guide/"')
    expect(content).toContain('href="#section"')
    expect(content).toContain('<a href="/raw/">Raw HTML</a>')
  })

  it('normalizes Markdown image paths for the Vue asset pipeline', () => {
    const content = md.render(`
![Root absolute](/image.png)

![Relative](image.png)

![External](https://example.com/image.png)
    `)

    expect(content).toContain('src="/image.png"')
    expect(content).toContain('src="./image.png"')
    expect(content).toContain('src="https://example.com/image.png"')
  })

  it('emits base-adjusted public image URLs through the Vite asset pipeline', async () => {
    const template = md.render('![Public image](/base-image.svg)')
    const virtualId = '/valaxy-base-test.vue'
    const result = await build({
      root: fixtureFolder.userRoot,
      base: '/repo/',
      logLevel: 'silent',
      plugins: [
        {
          name: 'valaxy:test-base-asset',
          resolveId(id) {
            if (id === 'virtual:valaxy-base-test')
              return virtualId
          },
          load(id) {
            if (id === virtualId)
              return `<template><main>${template}</main></template>`
          },
        },
        vue(),
      ],
      build: {
        write: false,
        minify: false,
        rollupOptions: {
          input: 'virtual:valaxy-base-test',
          external: ['vue'],
          preserveEntrySignatures: 'strict',
        },
      },
    })
    const buildResults = (Array.isArray(result) ? result : [result]) as Array<{
      output: Array<{ type: string, code?: string }>
    }>
    const code = buildResults
      .flatMap(item => item.output)
      .filter(output => output.type === 'chunk')
      .map(output => output.code || '')
      .join('\n')

    expect(code).toContain('"/repo/base-image.svg"')
  })
})
