import type { Header } from '@valaxyjs/utils'
import type { Token } from 'markdown-exit'
import type { PreviewComponentNode, PreviewComponentRules } from './components'
import { CORE_SCHEMA, load } from 'js-yaml/browser'
import { containerPlugin } from '../node/plugins/markdown/plugins/markdown-it/container'
import { setupMathTokens } from '../node/plugins/markdown/plugins/markdown-it/math'
import { setupAnchors, setupEmojiAndFootnotes, setupFigures, setupPageMetadata, setupToc } from '../node/plugins/markdown/portable'
import { createMarkdownEngine } from '../node/plugins/markdown/renderer'

import { setupComponentTokens } from './components'
import { isImageData, previewPath } from './protocol'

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
const tags = new Set('p span br hr h1 h2 h3 h4 h5 h6 a img figure figcaption blockquote ul ol li strong em s code pre table thead tbody tr th td div details summary nav section sup'.split(' '))
const attributes = new Set('class id title data-preview-component alt start tabindex aria-label loading decoding'.split(' '))

// Static filenames are encoded per segment. Markdown may leave characters
// such as @ and + literal. Compare only validated paths, decoding once.
function imageKey(value: string) {
  const path = previewPath(value)
  return path && decodeURIComponent(path)
}

function filterMarkup(html: string, article: URL, base: string, images: ReadonlyMap<string, string>, diagnostics: string[], media?: Record<string, string>) {
  const local = new Map<string, string>()
  for (const [key, data] of Object.entries(media ?? {})) {
    const path = imageKey(key)
    if (path && isImageData(data))
      local.set(path, data)
  }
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

      let url: URL
      try {
        // Like the SSG link and image transforms, root-relative Markdown URLs
        // start at Vite's base. Keep protocol-relative and external URLs intact.
        url = new URL(raw.startsWith('/') && !raw.startsWith('//') ? base + raw.slice(1) : raw, article)
      }
      catch {
        diagnostics.push('Restricted URL')
        continue
      }
      if (!['http:', 'https:'].includes(url.protocol)) {
        diagnostics.push('Restricted URL')
        continue
      }
      if (image) {
        // Use only the in-memory data or the exact URL from the host inventory.
        // Never probe unknown URLs or forward query strings from the draft.
        const key = url.origin === article.origin && imageKey(url.pathname)
        const src = key && (local.get(key) ?? images.get(key))
        if (!src) {
          diagnostics.push(`Missing or restricted image: ${raw}`)
          continue
        }
        el.setAttribute('src', src)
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

interface HeadingOptions {
  level?: number[]
  shouldAllowNested?: boolean
}

export interface PreviewMarkdownOptions {
  base?: string
  frontmatter?: Partial<Record<'title' | 'date' | 'type' | 'color' | 'prose' | 'aside' | 'katex' | 'categories' | 'tags', string | boolean | string[]>>
  blocks?: Partial<Record<'tip' | 'warning' | 'danger' | 'info' | 'details', { text: string }>>
  headers?: HeadingOptions
  toc?: HeadingOptions
  katex?: boolean | 'unsupported'
}

export function createPreviewRenderer(images: ReadonlySet<string>, components: PreviewComponentRules = {}, options: PreviewMarkdownOptions = {}) {
  const publicImages = new Map<string, string>()
  for (const image of images) {
    const key = imageKey(image)
    if (key)
      publicImages.set(key, image)
  }
  const md = createMarkdownEngine({ html: false, linkify: true, xhtmlOut: true })
  md.linkify.set({ fuzzyLink: false })
  md.use(containerPlugin, { textOnly: true, cssI18n: false, blocks: { details: { text: 'DETAILS' }, ...options.blocks } })
  setupEmojiAndFootnotes(md)
  setupAnchors(md)
  setupToc(md, options.toc)
  setupMathTokens(md)
  // Keep the parser synchronous. The preview upgrades only these escaped
  // placeholders once the optional, local KaTeX chunk is available.
  for (const kind of ['math_inline', 'math_block']) {
    md.renderer.rules[kind] = (tokens, idx, _, env) => {
      const text = md.utils.escapeHtml(tokens[idx].content)
      const block = kind === 'math_block'
      if (options.katex === 'unsupported')
        env.diagnostics.push('MathJax is unavailable in the preview')
      if (!env.math)
        return block ? `$$${text}$$` : `$${text}$`
      return block ? `<div class="preview-math">${text}</div>` : `<span class="preview-math">${text}</span>`
    }
  }
  if (Object.keys(components).length)
    setupComponentTokens(md, components)
  setupFigures(md)
  setupPageMetadata(md, options.headers)

  return (source: string, article: URL, media?: Record<string, string>) => {
    const diagnostics: string[] = []
    const { body, fields: draft } = parseDraft(source, diagnostics)
    const fields: Record<string, unknown> = { ...options.frontmatter, ...draft }
    const katex = typeof fields.katex === 'boolean' ? fields.katex : options.katex !== false
    const env = { title: '', headers: [] as Header[], components: [] as PreviewComponentNode[], diagnostics, math: katex && options.katex !== 'unsupported' }
    const tokens = md.parse(body, env)
    diagnoseSyntax(tokens, diagnostics)
    const html = filterMarkup(md.renderer.render(tokens, md.options, env), article, options.base ?? '/', publicImages, diagnostics, media)
    if (Object.hasOwn(fields, 'title') && typeof fields.title !== 'string')
      diagnostics.push('Invalid frontmatter: title')
    const title = typeof fields.title === 'string' && fields.title ? fields.title : env.title
    return { html, title, headers: env.headers, components: env.components, fields, diagnostics: [...new Set(diagnostics)] }
  }
}

function list(value: unknown) {
  if (typeof value === 'string')
    return [value]
  return Array.isArray(value) && value.every(v => typeof v === 'string') ? value : undefined
}

function titleColor(value: unknown) {
  if (typeof value !== 'string' || !/^(?:#[\da-f]{3,8}|[a-z]+)$/i.test(value))
    return
  const style = document.createElement('span').style
  style.color = value
  return style.color ? value : undefined
}

/** Only display data crosses into the article shell. Never forward arbitrary props. */
export function createDraftRenderer(images: ReadonlySet<string>, components?: PreviewComponentRules, options?: PreviewMarkdownOptions) {
  const render = createPreviewRenderer(images, components, options)
  return (source: string, article: URL, media?: Record<string, string>) => {
    const { fields, diagnostics, ...page } = render(source, article, media)
    const { prose, type, color, date, aside } = fields
    const display = {
      prose: prose === 'technical' || prose === 'editorial' || prose === 'yun' ? prose : undefined,
      type: typeof type === 'string' ? type : undefined,
      color: titleColor(color),
      date: typeof date === 'string' ? date : undefined,
      aside: typeof aside === 'boolean' ? aside : undefined,
      categories: list(fields.categories),
      tags: list(fields.tags),
    } as const
    for (const key of Object.keys(fields)) {
      if (key === 'title')
        continue
      if (key === 'katex') {
        if (typeof fields.katex !== 'boolean')
          diagnostics.push('Invalid frontmatter: katex')
      }
      else if (!Object.hasOwn(display, key)) {
        diagnostics.push(`Unsupported frontmatter: ${key}`)
      }
      else if (display[key as keyof typeof display] === undefined) {
        diagnostics.push(`Invalid frontmatter: ${key}`)
      }
    }
    const frontmatter = { ...display, categories: display.categories ?? [], tags: display.tags ?? [] }
    return { ...page, frontmatter, diagnostics }
  }
}

export type PreviewPage = ReturnType<ReturnType<typeof createDraftRenderer>>
