import { describe, expect, it } from 'vitest'
import { resolveOptions } from '../packages/valaxy/node'
import { createMarkdownRenderer } from '../packages/valaxy/node/plugins/markdown'
import { generateAutoExcerptMd, getExcerptByType } from '../packages/valaxy/node/plugins/vueRouter'
import { htmlToPlainText } from '../packages/valaxy/node/utils/html'
import { fixtureFolder } from './shared'

describe('generateAutoExcerptMd', () => {
  it('strips markdown headings', () => {
    const content = '# Title\n\nHello world.\n\n## Subtitle\n\nMore content here.'
    const result = generateAutoExcerptMd(content, 200)
    expect(result).not.toContain('# Title')
    expect(result).not.toContain('## Subtitle')
    expect(result).toContain('Hello world.')
    expect(result).toContain('More content here.')
  })

  it('truncates content longer than specified length', () => {
    const content = 'A'.repeat(300)
    const result = generateAutoExcerptMd(content, 100)
    expect(result).toBe(`${'A'.repeat(100)}...`)
    expect(result).toHaveLength(103) // 100 + '...'
  })

  it('does not truncate content shorter than or equal to length', () => {
    const content = 'Short content.'
    const result = generateAutoExcerptMd(content, 200)
    expect(result).toBe('Short content.')
  })

  it('returns empty string for heading-only content', () => {
    const content = '# Title\n## Subtitle\n### H3'
    const result = generateAutoExcerptMd(content, 200)
    expect(result).toBe('')
  })

  it('returns empty string for empty content', () => {
    expect(generateAutoExcerptMd('', 200)).toBe('')
    expect(generateAutoExcerptMd('   ', 200)).toBe('')
  })

  it('truncates mixed headings and content at specified length', () => {
    // No headings, pure body text for precise length control
    const content = 'First paragraph. Second paragraph and more text.'
    const result = generateAutoExcerptMd(content, 20)
    expect(result).toBe('First paragraph. Sec...')
  })

  it('handles content with no headings', () => {
    const content = 'Just plain text without any headings.'
    const result = generateAutoExcerptMd(content, 200)
    expect(result).toBe('Just plain text without any headings.')
  })
})

describe('getExcerptByType', async () => {
  const mdIt = await createMarkdownRenderer()

  it('returns rendered HTML for type "html"', async () => {
    const result = await getExcerptByType('**bold** text', 'html', mdIt)
    expect(result).toContain('<strong>bold</strong>')
    expect(result).toContain('text')
  })

  it('returns raw markdown for type "md"', async () => {
    const result = await getExcerptByType('**bold** text', 'md', mdIt)
    expect(result).toBe('**bold** text')
  })

  it('returns plain text for type "text"', async () => {
    const result = await getExcerptByType('**bold** text', 'text', mdIt)
    expect(result).not.toContain('<')
    expect(result).toContain('bold')
    expect(result).toContain('text')
  })

  it('returns raw string for type "ai"', async () => {
    const result = await getExcerptByType('**bold** text', 'ai', mdIt)
    expect(result).toBe('**bold** text')
  })

  it('returns raw string for unknown type (default branch)', async () => {
    const result = await getExcerptByType('hello', 'unknown' as any, mdIt)
    expect(result).toBe('hello')
  })

  it('returns empty string for empty excerpt', async () => {
    const result = await getExcerptByType('', 'html', mdIt)
    expect(result).toBe('')
  })

  it('should never return [object Promise] for any excerpt type', async () => {
    const excerptTypes = ['html', 'text', 'md', 'ai'] as const
    const markdown = '```ts\nconst x = 1\n```\n\nSome **bold** and `inline code`.'

    for (const type of excerptTypes) {
      const result = await getExcerptByType(markdown, type, mdIt)
      expect(result, `type "${type}" returned [object Promise]`).not.toContain('[object Promise]')
    }
  })

  it('should return a string, not a Promise, when awaited', async () => {
    const result = await getExcerptByType('hello', 'html', mdIt)
    expect(typeof result).toBe('string')
  })
})

describe('siteConfig.excerpt defaults', async () => {
  const options = await resolveOptions({ userRoot: fixtureFolder.userRoot })
  const { siteConfig } = options.config

  it('has excerpt config with correct defaults', () => {
    expect(siteConfig.excerpt).toBeDefined()
    expect(siteConfig.excerpt.type).toBe('html')
    expect(siteConfig.excerpt.auto).toBe(false)
    expect(siteConfig.excerpt.length).toBe(200)
  })
})

describe('htmlToPlainText', async () => {
  const mdIt = await createMarkdownRenderer()

  it('keeps heading casing, drops anchor zero-width space, and avoids duplicate figure captions', async () => {
    const markdown = '## Header\n\n![yun-bg](https://example.com/a.jpg)'
    expect(await getExcerptByType(markdown, 'text', mdIt)).toBe('Header\n\nyun-bg')
  })

  it('formats paragraphs, line breaks, lists, and tables cleanly', () => {
    expect(htmlToPlainText('<p>First paragraph.</p><p>Second paragraph.</p>')).toBe('First paragraph.\n\nSecond paragraph.')
    expect(htmlToPlainText('<p>Line 1<br>Line 2</p>')).toBe('Line 1\nLine 2')
    expect(htmlToPlainText('<ul><li>one</li><li>two</li></ul>')).toBe('one\ntwo')
    expect(htmlToPlainText('<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>')).toBe('A B\n1 2')
  })

  it('keeps inline words intact and decodes HTML entities', () => {
    expect(htmlToPlainText('<p><strong>Val</strong>axy</p>')).toBe('Valaxy')
    expect(htmlToPlainText('<p>A &amp; B &lt; C &gt; D</p>')).toBe('A & B < C > D')
    expect(htmlToPlainText('<p><a href="https://valaxy.site">Valaxy</a></p>')).toBe('Valaxy')
  })

  it('preserves preformatted line breaks and strips non-content elements', () => {
    expect(htmlToPlainText('<pre><code>const x = 1\nconst y = 2\n</code></pre><p>After code.</p>')).toBe('const x = 1\nconst y = 2\n\nAfter code.')
    expect(htmlToPlainText('<script>alert(1)</script><style>.a{color:red}</style><template>hidden</template><noscript>fallback</noscript><p>Visible</p>')).toBe('Visible')
  })

  it('retains image alt text when no figcaption is present', () => {
    expect(htmlToPlainText('<p><img src="https://example.com/a.jpg" alt="pic"></p>')).toBe('pic')
    expect(htmlToPlainText('<figure><img src="https://example.com/a.jpg" alt="pic"></figure>')).toBe('pic')
    expect(htmlToPlainText('<figure><img src="https://example.com/a.jpg" alt="pic"><figcaption>Caption</figcaption></figure>')).toBe('Caption')
  })

  it('returns empty string for empty input', () => {
    expect(htmlToPlainText('')).toBe('')
  })
})
