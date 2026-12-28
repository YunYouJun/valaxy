import { Parser } from 'htmlparser2'

const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'head'])
const PARAGRAPH_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'details',
  'dialog',
  'div',
  'dl',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'main',
  'nav',
  'ol',
  'p',
  'section',
  'summary',
  'table',
  'ul',
])
const LINE_TAGS = new Set(['dd', 'dt', 'li', 'tr'])
const CELL_TAGS = new Set(['td', 'th'])

function isHeaderAnchor(name: string, attribs: Record<string, string>) {
  return name === 'a' && typeof attribs.class === 'string' && attribs.class.split(/\s+/).includes('header-anchor')
}

interface FigureFrame {
  imgAlts: string[]
  hasCaptionText: boolean
  figcaptionDepth: number
}

/**
 * Convert rendered HTML into readable plain text using Valaxy's existing
 * `htmlparser2` dependency instead of `html-to-text`.
 */
export function htmlToPlainText(html: string): string {
  if (!html)
    return ''

  const chunks: string[] = []
  let hasOutput = false
  // 0: none, 1: space, 2: newline, 3: blank line
  let pendingBreak = 0
  let depth = 0
  let skipUntilDepth = -1
  let preDepth = 0
  let preBuffer = ''
  const figureStack: FigureFrame[] = []

  const queueBreak = (level: number) => {
    if (hasOutput && level > pendingBreak)
      pendingBreak = level
  }

  const flushBreak = () => {
    if (pendingBreak === 1)
      chunks.push(' ')
    else if (pendingBreak === 2)
      chunks.push('\n')
    else if (pendingBreak === 3)
      chunks.push('\n\n')
    pendingBreak = 0
  }

  const appendInlineText = (text: string) => {
    const normalized = text.replace(/\s+/g, ' ')
    if (normalized === ' ') {
      queueBreak(1)
      return
    }
    const hasLeadingSpace = normalized.startsWith(' ')
    const hasTrailingSpace = normalized.endsWith(' ')
    const content = normalized.trim()
    if (hasLeadingSpace)
      queueBreak(1)
    if (content) {
      flushBreak()
      chunks.push(content)
      hasOutput = true
    }
    if (hasTrailingSpace)
      queueBreak(1)
  }

  const parser = new Parser({
    onopentag(name, attribs) {
      depth++
      if (skipUntilDepth !== -1)
        return
      if (SKIP_TAGS.has(name) || isHeaderAnchor(name, attribs)) {
        skipUntilDepth = depth
        return
      }
      if (name === 'br') {
        if (preDepth > 0)
          preBuffer += '\n'
        else
          queueBreak(2)
        return
      }
      if (name === 'pre') {
        queueBreak(3)
        if (preDepth === 0)
          preBuffer = ''
        preDepth++
        return
      }
      if (name === 'figure') {
        figureStack.push({ imgAlts: [], hasCaptionText: false, figcaptionDepth: 0 })
        queueBreak(3)
        return
      }
      if (name === 'figcaption') {
        if (figureStack.length > 0)
          figureStack.at(-1)!.figcaptionDepth++
        queueBreak(3)
        return
      }
      if (name === 'img') {
        const alt = attribs.alt?.trim()
        if (alt) {
          if (preDepth > 0)
            preBuffer += alt
          else if (figureStack.length > 0 && figureStack.at(-1)!.figcaptionDepth === 0)
            figureStack.at(-1)!.imgAlts.push(alt)
          else
            appendInlineText(alt)
        }
        return
      }
      if (PARAGRAPH_TAGS.has(name))
        queueBreak(3)
      else if (LINE_TAGS.has(name))
        queueBreak(2)
      else if (CELL_TAGS.has(name))
        queueBreak(1)
    },
    ontext(text) {
      if (skipUntilDepth !== -1)
        return
      if (figureStack.length > 0 && figureStack.at(-1)!.figcaptionDepth > 0 && /\S/.test(text))
        figureStack.at(-1)!.hasCaptionText = true
      if (preDepth > 0) {
        preBuffer += text.replace(/\r\n?/g, '\n')
        return
      }
      appendInlineText(text)
    },
    onclosetag(name) {
      const wasSkipping = skipUntilDepth !== -1
      if (skipUntilDepth === depth)
        skipUntilDepth = -1
      depth--
      if (wasSkipping)
        return
      if (name === 'pre') {
        preDepth--
        if (preDepth === 0) {
          const text = preBuffer.replace(/^\n+|\n+$/g, '')
          if (text) {
            flushBreak()
            chunks.push(text)
            hasOutput = true
          }
          preBuffer = ''
          queueBreak(3)
        }
        return
      }
      if (name === 'figcaption') {
        if (figureStack.length > 0 && figureStack.at(-1)!.figcaptionDepth > 0)
          figureStack.at(-1)!.figcaptionDepth--
        queueBreak(3)
        return
      }
      if (name === 'figure') {
        const frame = figureStack.pop()
        if (frame && !frame.hasCaptionText && frame.imgAlts.length > 0) {
          for (const alt of frame.imgAlts) {
            appendInlineText(alt)
            queueBreak(1)
          }
        }
        queueBreak(3)
        return
      }
      if (PARAGRAPH_TAGS.has(name))
        queueBreak(3)
      else if (LINE_TAGS.has(name))
        queueBreak(2)
      else if (CELL_TAGS.has(name))
        queueBreak(1)
    },
  })

  parser.end(html)
  return chunks.join('')
}
