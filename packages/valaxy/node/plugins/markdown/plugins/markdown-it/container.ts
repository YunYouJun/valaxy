// ref vitepress
// src/node/markdown/plugins/containers.ts

import type { Token } from 'markdown-exit'

import type { MarkdownRenderer } from '../../renderer'
import container from 'markdown-it-container'
import {
  extractTitle,
} from './preWrapper'

type ContainerPlugin = (
  md: MarkdownRenderer,
  name: string,
  options?: {
    validate?: (params: string, markup: string) => boolean
    render?: (tokens: Token[], idx: number) => string
  },
) => void
const containerCompat = container as unknown as ContainerPlugin

type ContainerArgs = [
  typeof containerCompat,
  string,
  {
    render: (tokens: Token[], idx: number) => string
  },
]

function createContainer(key: string, block: BlockItem = {}, md: MarkdownRenderer, textOnly = false): ContainerArgs {
  const classes = key
  return [
    containerCompat,
    classes,
    {
      render(tokens, idx) {
        const token = tokens[idx]
        if (token.nesting === 1) {
          token.attrJoin('class', `${classes} custom-block`)
          const attrs = md.renderer.renderAttrs(token)
          const info = token.info.trim().slice(classes.length).trim()

          let iconTag = ''
          if (block.icon)
            iconTag = `<i class="icon ${block.icon}" ${block.color ? `style="color: ${block.color}"` : ''}></i>`

          const title = textOnly
            ? md.utils.escapeHtml(info || block.text || key)
            : info || `<VT content="blocks.${key}" />`
          const titleClass
            = `custom-block-title${info ? '' : ' custom-block-title-default'}`

          if (classes === 'details')
            return `<details ${attrs}><summary>${title}</summary>\n`
          return `<div ${attrs}><p class="${titleClass}">${iconTag}${title}</p>\n`
        }
        else {
          return classes === 'details' ? '</details>\n' : '</div>\n'
        }
      },
    },
  ]
}

export interface BlockItem {
  text?: string
  icon?: string
  color?: string
}

export interface Blocks {
  tip?: BlockItem
  warning?: BlockItem
  danger?: BlockItem
  info?: BlockItem
  details?: BlockItem
}

export interface ContainerOptions {
  /** Render literal titles without HTML or Vue translation components. */
  textOnly?: boolean
  blocks?: Blocks
  languages?: string[]
  cssI18n?: boolean
  getCssI18nConfig?: () => {
    enabled: boolean
    languages: string[]
  }
}

const defaultBlocksOptions: Blocks = {
  tip: {
    text: 'TIP',
  },
  warning: {
    text: 'WARNING',
  },
  danger: {
    text: 'DANGER',
  },
  info: {
    text: 'INFO',
  },
  details: {
    text: 'Details',
  },
}

export function containerPlugin(md: MarkdownRenderer, containerOptions: ContainerOptions = {}) {
  const blockKeys = new Set(Object.keys({ ...defaultBlocksOptions, ...containerOptions.blocks }))
  blockKeys.forEach((optionKey) => {
    const key = optionKey as keyof Blocks
    const userOption = containerOptions.blocks?.[key] || {}
    const option: BlockItem = { ...defaultBlocksOptions[key], ...userOption }
    md.use(...createContainer(optionKey, option, md, containerOptions.textOnly))
  })

  // explicitly escape Vue syntax
  md.use(containerCompat, 'v-pre', {
    render: (tokens: Token[], idx: number) =>
      tokens[idx].nesting === 1 ? `<div v-pre>\n` : `</div>\n`,
  })
  md.use(containerCompat, 'raw', {
    render: (tokens: Token[], idx: number) =>
      tokens[idx].nesting === 1 ? `<div class="vp-raw">\n` : `</div>\n`,
  })

  const staticLanguages = (
    containerOptions.languages?.length
      ? containerOptions.languages
      : ['zh-CN', 'en']
  )
    .map(lang => typeof lang === 'string' ? lang.trim() : '')
    .filter(Boolean)

  md.use(containerCompat, 'valaxy-css-i18n', {
    validate(params: string) {
      const resolved = containerOptions.getCssI18nConfig?.()
      const enabled = resolved ? resolved.enabled : containerOptions.cssI18n !== false
      if (!enabled)
        return false

      const rawLanguages = resolved ? resolved.languages : staticLanguages
      const languages = rawLanguages.length > 0 ? rawLanguages : ['zh-CN', 'en']
      const lang = params.trim().split(' ', 2)[0]
      return Boolean(lang) && languages.some(item => item.trim() === lang)
    },
    render(tokens: Token[], idx: number) {
      if (tokens[idx].nesting === 1) {
        const lang = tokens[idx].info.trim().split(' ', 2)[0]
        return `<div lang="${md.utils.escapeHtml(lang)}" data-valaxy-i18n>\n`
      }
      return '</div>\n'
    },
  })

  md.use(...createCodeGroup(md))
}

const NAMED_HTML_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['AMP', '&'],
  ['lt', '<'],
  ['LT', '<'],
  ['gt', '>'],
  ['GT', '>'],
  ['quot', '"'],
  ['QUOT', '"'],
  ['apos', '\''],
  ['nbsp', '\u00A0'],
  ['copy', '©'],
  ['COPY', '©'],
  ['reg', '®'],
  ['REG', '®'],
  ['trade', '™'],
  ['mdash', '—'],
  ['ndash', '–'],
  ['hellip', '…'],
])

function decodeHtmlEntities(input: string): string {
  return input.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]+));/gi, (match, dec?: string, hex?: string, named?: string) => {
    if (dec !== undefined || hex !== undefined) {
      const code = Number.parseInt(dec ?? hex!, dec !== undefined ? 10 : 16)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF))
        return '\uFFFD'
      return String.fromCodePoint(code)
    }
    if (named) {
      const resolved = NAMED_HTML_ENTITIES.get(named)
      if (resolved !== undefined)
        return resolved
    }
    return match
  })
}

function createCodeGroup(md: MarkdownRenderer): ContainerArgs {
  return [
    containerCompat,
    'code-group',
    {
      render(tokens, idx) {
        if (tokens[idx].nesting === 1) {
          let tabs = ''
          let checked = 'checked'

          for (
            let i = idx + 1;
            !(
              tokens[i].nesting === -1
              && tokens[i].type === 'container_code-group_close'
            );
            ++i
          ) {
            const isHtml = tokens[i].type === 'html_block'

            if (
              (tokens[i].type === 'fence' && tokens[i].tag === 'code')
              || isHtml
            ) {
              const title = extractTitle(
                isHtml ? tokens[i].content : tokens[i].info,
                isHtml,
              )

              if (title) {
                const rawTitle = isHtml ? decodeHtmlEntities(title) : title
                const escapedTitle = md.utils.escapeHtml(rawTitle)
                tabs += `<input type="radio" name="group-${idx}" id="tab-${i}" ${checked}/>`
                tabs += `<label v-pre data-title="${escapedTitle}" for="tab-${i}">${escapedTitle}</label>`

                if (checked && !isHtml)
                  tokens[i].info += ' active'
                checked = ''
              }
            }
          }

          return `<div class="vp-code-group"><div class="tabs">${tabs}</div><div class="blocks">\n`
        }
        return `</div></div>\n`
      },
    },
  ]
}
