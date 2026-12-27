import type { Header } from '@valaxyjs/utils'
import type { Token } from 'markdown-exit'
import { CORE_SCHEMA, load } from 'js-yaml/browser'
import { containerPlugin } from '../node/plugins/markdown/plugins/markdown-it/container'
import { setupAnchors, setupEmojiAndFootnotes, setupFigures, setupPageMetadata, setupToc } from '../node/plugins/markdown/portable'
import { createMarkdownEngine } from '../node/plugins/markdown/renderer'

function parseDraft(source: string, diagnostics: string[]) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const match = /^---[ \t]*\n([\s\S]*?)^---[ \t]*(?:\n|$)/m.exec(text)
  const fields: Record<string, unknown> = {}
  if (!match || match.index !== 0) {
    if (/^---[ \t]*\n/.test(text))
      diagnostics.push('Unclosed frontmatter')
    return { body: text, fields }
  }

  try {
    const value = load(match[1], { schema: CORE_SCHEMA, maxAliases: 0 })
    if (value && typeof value === 'object' && !Array.isArray(value))
      return { body: text.slice(match[0].length), fields: value as Record<string, unknown> }
    if (value != null)
      diagnostics.push('Expected a frontmatter mapping')
  }
  catch {
    diagnostics.push('Invalid YAML frontmatter')
  }
  return { body: text.slice(match[0].length), fields }
}

// Inspect parsed text and container titles. Code examples and autolinks have
// their own tokens and should not produce warnings about literal syntax.
function diagnoseSyntax(tokens: Token[], diagnostics: string[]) {
  for (const token of tokens) {
    if (token.children)
      diagnoseSyntax(token.children, diagnostics)
    if (token.type === 'fence' && /^mermaid\b/i.test(token.info.trim()))
      diagnostics.push('Unsupported Markdown extension')

    const container = token.nesting === 1 && token.type.startsWith('container_')
    if (!container && token.type !== 'text')
      continue
    const text = container ? token.info.trim() : token.content
    if (container ? !/^(?:tip|warning|danger|info|details)(?:\s|$)/.test(text) : /^\s*:{3,}[ \t]*[^\s:]/m.test(text))
      diagnostics.push('Unsupported Markdown extension')
    if (/<\/?[a-z][\w:-]*(?:\s|\/?>)|<!--|\{\{|^\s*<<</im.test(text))
      diagnostics.push('HTML, components, Vue expressions and includes are text only')
    if (/\]\(\s*(?:javascript|data|vbscript):/i.test(text))
      diagnostics.push('Restricted URL')
  }
}

// Only generated Markdown elements reach the live document. Inspect an inert
// template first, including links produced by extensions (TOC, footnotes).
const tags = new Set('p br hr h1 h2 h3 h4 h5 h6 a img figure figcaption blockquote ul ol li strong em s code pre table thead tbody tr th td div details summary nav section sup'.split(' '))
const attributes = new Set('class id title alt start tabindex aria-label loading decoding'.split(' '))

function filterMarkup(html: string, article: URL, images: ReadonlySet<string>, diagnostics: string[]) {
  const template = document.createElement('template')
  template.innerHTML = html
  for (const el of template.content.querySelectorAll('*')) {
    if (!tags.has(el.localName)) {
      diagnostics.push(`Unsupported element: ${el.localName}`)
      el.replaceWith(el.textContent || '')
      continue
    }
    for (const attr of Array.from(el.attributes)) {
      if (attributes.has(attr.name))
        continue

      const image = el.localName === 'img' && attr.name === 'src'
      const link = el.localName === 'a' && attr.name === 'href'
      const raw = attr.value
      if (link && raw.startsWith('#'))
        continue

      el.removeAttribute(attr.name)
      if (!image && !link)
        continue

      const url = URL.parse(raw, article)
      if (!url || !['http:', 'https:'].includes(url.protocol)) {
        diagnostics.push('Restricted URL')
        continue
      }
      if (image) {
        // Only public images declared by the static host. Never probe unknown
        // URLs or forward draft query strings to an image server.
        if (url.origin !== article.origin || !images.has(url.pathname)) {
          diagnostics.push(`Missing or restricted image: ${raw}`)
          continue
        }
        el.setAttribute('src', url.pathname)
      }
      else {
        if (url.origin === article.origin)
          url.pathname = url.pathname.replace(/(^|\/)index\.md$/i, '$1').replace(/\.md$/, '')
        el.setAttribute('href', url.href)
      }
    }
  }
  return template.innerHTML
}

export function createPreviewRenderer(images: ReadonlySet<string>) {
  const md = createMarkdownEngine({ html: false, linkify: true, xhtmlOut: true })
  md.linkify.set({ fuzzyLink: false })
  md.use(containerPlugin, { textOnly: true, cssI18n: false, blocks: { details: { text: 'DETAILS' } } })
  setupEmojiAndFootnotes(md)
  setupAnchors(md)
  setupToc(md)
  setupFigures(md)
  setupPageMetadata(md)

  return (source: string, article: URL) => {
    const diagnostics: string[] = []
    const { body, fields } = parseDraft(source, diagnostics)
    const env = { title: '', headers: [] as Header[] }
    const tokens = md.parse(body, env)
    diagnoseSyntax(tokens, diagnostics)
    const html = filterMarkup(md.renderer.render(tokens, md.options, env), article, images, diagnostics)
    if (Object.hasOwn(fields, 'title') && typeof fields.title !== 'string')
      diagnostics.push('Invalid frontmatter: title')
    const title = typeof fields.title === 'string' && fields.title ? fields.title : env.title
    return { html, title, headers: env.headers, fields, diagnostics: [...new Set(diagnostics)] }
  }
}
