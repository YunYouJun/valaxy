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
date: {}
categories: [[nested]]
tags: [one, 2]
---
# Fallback`, path)
    expect(draft.title).toBe('Fallback')
    expect(draft.frontmatter.color).toBeUndefined()
    for (const key of ['title', 'type', 'prose', 'color', 'aside', 'date', 'categories', 'tags'])
      expect(draft.diagnostics).toContain(`Invalid frontmatter: ${key}`)
    const next = render('---\ncolor: teal\naside: false\ntags: [one, two]\n---\n## OK', path)
    expect(next.diagnostics).toEqual([])
    expect(next.frontmatter).toMatchObject({ color: 'teal', aside: false, tags: ['one', 'two'] })
  })
})
