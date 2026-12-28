// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createYunDraftRenderer } from '../packages/valaxy-theme-yun/preview/draft'

const render = createYunDraftRenderer(new Set(['/blog/posts/picture.png']))
const path = new URL('https://example.org/blog/posts/entry')

describe('yun preview revisions', () => {
  it('replaces metadata, heading IDs, TOC, body and footnote state together', () => {
    const first = render('---\r\ntitle: From YAML\r\nprose: technical\r\ntags: [One]\r\n---\r\n# Body\n\n[[toc]]\n\n## A\n\n## A\n\n::: tip\nTest[^ref]\n:::\n\n[^ref]: Note', path)
    expect(first.title).toBe('From YAML')
    expect(first.frontmatter).toMatchObject({ prose: 'technical', tags: ['One'] })
    expect(first.headers.map(h => h.slug)).toEqual(['a', 'a-1'])
    expect(first.html).toContain('href="#a-1"')
    expect(first.html).toContain('custom-block-title-default')
    expect(first.html).toContain('id="fn1"')

    const second = render('# Fallback\n\n## New\n\n### Nested', path)
    expect(second.title).toBe('Fallback')
    expect(second.frontmatter.prose).toBeUndefined()
    expect(second.frontmatter.tags).toEqual([])
    expect(second.headers).toMatchObject([{ slug: 'new', children: [{ slug: 'nested' }] }])
    expect(second.html).not.toMatch(/fn1|Note|custom-block/)
    expect(render('', path)).toMatchObject({ title: '', headers: [], html: '' })
  })

  it('keeps incomplete edits local and ignores executable fields and markup', () => {
    const bad = render('---\ntitle: [\n---\n## Valid', path)
    expect(bad.diagnostics).toContain('Invalid YAML frontmatter')
    expect(bad.headers[0].slug).toBe('valid')
    const draft = render(`---
coverComponent: AnyComponent
color: "red;background:url(//other)"
---
::: warning <img src=x onerror="alert(1)">
<script>alert(1)</script> {{ run() }}
:::

[click](javascript:alert(1)) ![x](data:image/png;base64,AAAA)
`, path)
    expect(draft.frontmatter).not.toHaveProperty('coverComponent')
    expect(draft.frontmatter.color).toBeUndefined()
    expect(draft.diagnostics).toContain('Restricted URL')
    expect(draft.html).toContain('&lt;img')
    expect(draft.html).toContain('&lt;script&gt;')
    expect(draft.html).toContain('{{ run() }}')
    expect(draft.html).not.toMatch(/<script|<img[^>]+src=|href="javascript:/)
  })

  it('resolves against the publish path and only loads known local images', () => {
    const { html, diagnostics } = render('![ok](./picture.png) [read](../other.md#next) ![unknown](//other.test/blog/posts/picture.png)', path)
    expect(html).toContain('src="/blog/posts/picture.png"')
    expect(html).toContain('href="https://example.org/blog/other#next"')
    expect(html).not.toContain('other.test')
    expect(diagnostics).toHaveLength(1)
  })

  it('matches literal and encoded filenames without forwarding the draft URL', () => {
    const file = '/blog/posts/%E4%BA%91%402x%2B%2C.png'
    const draft = createYunDraftRenderer(new Set([file]))
    for (const name of ['云@2x+,.png', '%E4%BA%91%402x%2b%2C.png']) {
      const page = draft(`![ok](./${name}?secret=1#sub)`, path)
      expect(page.diagnostics).toEqual([])
      expect(page.html).toContain(`src="${file}"`)
      const data = 'data:image/png;base64,YQ=='
      const local = draft(`![ok](./${name})`, path, { '/blog/posts/云@2x+,.png': data })
      expect(local.html).toContain(`src="${data}"`)
    }
    for (const other of ['../posts%2F云@2x+,.png', './云%25402x+,.png', `//other.test${file}`]) {
      const page = draft(`![unknown](${other})`, path)
      expect(page.diagnostics).toHaveLength(1)
      expect(page.html).not.toContain('src=')
    }
  })

  it('applies the deployment base to root-relative links and restores site defaults on each edit', () => {
    const draft = createYunDraftRenderer(new Set(['/blog/posts/picture.png']), {}, {
      base: '/blog/',
      frontmatter: { aside: false, color: 'teal', prose: 'editorial', tags: ['site'] },
    })
    const changed = draft('---\naside: true\ncolor: red\nprose: yun\ntags: []\n---\n# Changed', path)
    expect(changed.frontmatter).toMatchObject({ aside: true, color: 'red', prose: 'yun', tags: [] })
    const next = draft('![ok](/posts/picture.png) [guide](/guide.md#top) [other](//another.test/page.md)', path)
    expect(next.frontmatter).toMatchObject({ aside: false, color: 'teal', prose: 'editorial', tags: ['site'] })
    expect(next.diagnostics).toEqual([])
    expect(next.html).toContain('src="/blog/posts/picture.png"')
    expect(next.html).toContain('href="https://example.org/blog/guide#top"')
    expect(next.html).toContain('href="https://another.test/page.md"')
  })

  it('diagnoses restricted syntax once, without flagging examples or autolinks', () => {
    const examples = [
      '`{{ binding }}` and `Array<T>`',
      '<https://example.org>',
      '```vue\n<MyComponent />\n```',
      '    :::raw\n    <script>\n    :::',
    ]
    expect(render(examples.join('\n\n'), path).diagnostics).toEqual([])
    for (const source of [':::raw', '::: v-pre', ':::custom', '```mermaid\ngraph TD\n```'])
      expect(render(`${source}\n\n:::`, path).diagnostics).toContain('Unsupported Markdown extension')
    expect(render(':::tip\nText\n:::', path).diagnostics).toEqual([])
    expect(render('![a](data:image/png;base64,AAAA)', path).diagnostics).toEqual(['Restricted URL'])
    expect(render('::: tip <MyWidget />\nText\n:::', path).diagnostics).toContainEqual(expect.stringContaining('HTML'))
  })

  it('reports invalid display fields and resets them on the next revision', () => {
    const draft = render(`---
title: [bad]
type: 42
prose: invalid
color: "#12345"
aside: "no"
katex: "yes"
date: {}
categories: [[nested]]
tags: [one, 2]
---
# Fallback`, path)
    expect(draft.title).toBe('Fallback')
    expect(draft.frontmatter.color).toBeUndefined()
    for (const key of ['title', 'type', 'prose', 'color', 'aside', 'katex', 'date', 'categories', 'tags'])
      expect(draft.diagnostics).toContain(`Invalid frontmatter: ${key}`)
    const next = render('---\ncolor: teal\naside: false\ntags: [one, two]\n---\n## OK', path)
    expect(next.diagnostics).toEqual([])
    expect(next.frontmatter).toMatchObject({ color: 'teal', aside: false, tags: ['one', 'two'] })
  })
})

describe('opt-in extensions', () => {
  it('keeps registered nodes structured and accepts only declared literal props', () => {
    const draft = createYunDraftRenderer(new Set(), { TrailMarker: { props: { tone: ['sky'] } } })
    const page = draft('<TrailMarker tone="sky">Way up</TrailMarker>', path)
    expect(page.components).toEqual([{ name: 'TrailMarker', content: 'Way up', props: { tone: 'sky' } }])
    expect(page.html).toContain('data-preview-component="0"')
    const empty = draft('<TrailMarker tone="sky" />', path)
    expect(empty.components).toEqual([{ name: 'TrailMarker', content: '', props: { tone: 'sky' } }])
    expect(empty.diagnostics).toEqual([])
    for (const source of [
      '<TrailMarker :tone="input" />',
      '<TrailMarker tone="red" />',
      '<TrailMarker tone="sky" onclick="run()" />',
      '<TrailMarker>{{ input }}</TrailMarker>',
      '<Other />',
    ]) {
      const invalid = draft(source, path)
      expect(invalid.components).toEqual([])
      expect(invalid.diagnostics.length).toBeGreaterThan(0)
      expect(invalid.html).not.toContain('data-preview-component')
    }
  })

  it('isolates mapped media and math between revisions', () => {
    const image = '![map](./local.png)'
    const data = 'data:image/png;base64,YQ=='
    const page = render(`${image}\n\n$x$ and \`$y$\``, path, { '/blog/posts/local.png': data })
    expect(page.html).toContain(`src="${data}"`)
    const local = render('![图](./云.png)', new URL('/blog/文章/山路', path), { '/blog/文章/云.png': data })
    expect(local.html).toContain(`src="${data}"`)
    expect(local.diagnostics).toEqual([])
    expect(page.html).toContain('class="preview-math">x</span>')
    expect(page.html).toContain('<code>$y$</code>')
    expect(render(image, path).diagnostics).toHaveLength(1)
    expect(render('---\nkatex: false\n---\n$x$', path).html).not.toContain('preview-math')
  })

  it('uses portable site options without passing render hooks to the browser', () => {
    const draft = createYunDraftRenderer(new Set(), {}, {
      blocks: { tip: { text: '提示' } },
      toc: { level: [2] },
      headers: { level: [3] },
      katex: false,
    })
    const page = draft('[[toc]]\n\n## A\n\n### B\n\n::: tip\n$x$\n:::', path)
    expect(page.headers.map(h => h.slug)).toEqual(['b'])
    expect(page.html).toContain('提示')
    expect(page.html.match(/<nav.*?<\/nav>/s)?.[0]).not.toContain('href="#b"')
    expect(page.html).not.toContain('preview-math')
    expect(draft('---\nkatex: true\n---\n$x$', path).html).toContain('preview-math')
    const mathjax = createYunDraftRenderer(new Set(), {}, { katex: 'unsupported' })
    expect(mathjax('$x$', path).diagnostics).toContain('MathJax is unavailable in the preview')
  })
})
