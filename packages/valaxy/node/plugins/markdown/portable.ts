import type { HeadersPluginOptions } from '@mdit-vue/plugin-headers'
import type { TocPluginOptions } from '@mdit-vue/plugin-toc'
import type { MarkdownRenderer } from './renderer'
import type { MarkdownAnchorOptions, MarkdownAnchorPermalinkGenerator, MarkdownAnchorPermalinkOptions, MarkdownOptions } from './types'
import { tocPlugin } from '@mdit-vue/plugin-toc'
import { resolveHeadersFromTokens, resolveTitleFromToken, slugify } from '@mdit-vue/shared'
import anchorPlugin from 'markdown-it-anchor'
import { full as emojiPlugin } from 'markdown-it-emoji'
import footnotePlugin from 'markdown-it-footnote'
import imageFigures from 'markdown-it-image-figures'

// Keep this import graph portable. SFC, tooltip components and build hooks
// are installed separately, in their original order, by the Node adapter.
const tocPluginCompat = tocPlugin as unknown as (md: MarkdownRenderer, options: TocPluginOptions) => void
const emojiPluginCompat = emojiPlugin as unknown as (md: MarkdownRenderer) => void
const footnotePluginCompat = footnotePlugin as unknown as (md: MarkdownRenderer) => void
const anchorPluginCompat = anchorPlugin as unknown as {
  (md: MarkdownRenderer, options?: MarkdownAnchorOptions): void
  permalink: {
    linkInsideHeader: (options?: MarkdownAnchorPermalinkOptions) => MarkdownAnchorPermalinkGenerator
  }
}

export function setupPageMetadata(md: MarkdownRenderer, headers?: HeadersPluginOptions | boolean) {
  const headersOptions: HeadersPluginOptions = typeof headers === 'boolean'
    ? {}
    : headers || {}
  const {
    level = [2, 3, 4, 5, 6],
    shouldAllowNested = false,
    slugify: headersSlugify = slugify,
    format,
  } = headersOptions

  // The @mdit-vue headers and title plugins monkey-patch renderer.render().
  // markdown-exit honors sync renderer wrappers by routing renderAsync() back
  // through render(), where an async fence/highlighter rule cannot be awaited.
  // Extract the same metadata in the core pipeline instead. Callers register
  // this rule after user plugins so it observes the final parsed token stream.
  md.core.ruler.push('valaxy_page_metadata', (state) => {
    type HeadersTokens = Parameters<typeof resolveHeadersFromTokens>[0]
    type TitleToken = Parameters<typeof resolveTitleFromToken>[0]
    const tokens = state.tokens as unknown as HeadersTokens

    state.env.headers = resolveHeadersFromTokens(tokens, {
      level,
      shouldAllowHtml: false,
      shouldAllowNested,
      shouldEscapeText: false,
      slugify: headersSlugify,
      format,
    })

    const titleTokenIndex = state.tokens.findIndex(token => token.tag === 'h1')
    state.env.title = titleTokenIndex > -1
      ? resolveTitleFromToken(state.tokens[titleTokenIndex + 1] as unknown as TitleToken, {
          shouldAllowHtml: false,
          shouldEscapeText: false,
        })
      : ''
  })
}

export function setupEmojiAndFootnotes(md: MarkdownRenderer) {
  md.use(emojiPluginCompat)
    .use(footnotePluginCompat)
}

export function setupAnchors(md: MarkdownRenderer, options?: MarkdownAnchorOptions) {
  md.use(anchorPluginCompat, {
    slugify,
    getTokensText: (tokens) => {
      return tokens
        .filter(t => !['html_inline', 'emoji'].includes(t.type))
        .map(t => t.content)
        .join('')
    },
    permalink: anchorPluginCompat.permalink.linkInsideHeader({
      symbol: '&ZeroWidthSpace;',
      renderAttrs: (slug, state) => {
        // Find `heading_open` with the id identical to slug
        const idx = state.tokens.findIndex((token) => {
          const attrs = token.attrs
          const id = attrs?.find(attr => attr[0] === 'id')
          return id && slug === id[1]
        })
        // Get the actual heading content
        const title = state.tokens[idx + 1].content
        return {
          'aria-label': `Permalink to "${title}"`,
        }
      },
    }),
    ...options,
  })
}

export function setupToc(md: MarkdownRenderer, options?: TocPluginOptions) {
  md.use(tocPluginCompat, { slugify, ...options })
}

export function setupFigures(md: MarkdownRenderer, options?: Partial<MarkdownOptions['imageFigures']>) {
  md.use(imageFigures, { figcaption: true, lazy: true, async: true, ...options })
}
