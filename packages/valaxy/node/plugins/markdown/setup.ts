import type { SfcPluginOptions } from '@mdit-vue/plugin-sfc'
import type { UserSiteConfig } from '../../../types'

import type { ResolvedValaxyOptions } from '../../types'
import type { ComponentsPluginAPI } from '../components'
import type { MarkdownBase } from './base'
import type { MarkdownRenderer } from './renderer'
import type { ThemeOptions } from './types'

import { sfcPlugin } from '@mdit-vue/plugin-sfc'
import attrsPlugin from 'markdown-it-attrs'
import TaskLists from 'markdown-it-task-lists'
import { groupIconMdPlugin } from 'vitepress-plugin-group-icons'
import { isCssI18nEnabled, isKatexPluginNeeded, isMathJaxEnabled, resolveCssI18nLanguages } from '../../config/valaxy'

import { createMarkdownBaseResolver } from './base'
import { isPromiseLike, mapRenderResult } from './plugins/async-utils'
import { demoPlugin } from './plugins/demo'
import { imagePlugin } from './plugins/image'
import { linkPlugin } from './plugins/link'
import { containerPlugin } from './plugins/markdown-it/container'
import { footnoteTooltipPlugin } from './plugins/markdown-it/footnoteTooltip'
import { highlightLinePlugin } from './plugins/markdown-it/highlightLines'
import Katex from './plugins/markdown-it/katex'

import { lineNumberPlugin } from './plugins/markdown-it/lineNumbers'
import { preWrapperPlugin } from './plugins/markdown-it/preWrapper'
import { snippetPlugin } from './plugins/markdown-it/snippet'
import { mermaidMigrationPlugin } from './plugins/mermaidMigration'
import { setupAnchors, setupEmojiAndFootnotes, setupFigures, setupPageMetadata, setupToc } from './portable'

export const defaultCodeTheme = { light: 'github-light-high-contrast', dark: 'github-dark-high-contrast' } as const as ThemeOptions

// These plugins only use markdown-it's stable structural plugin interface.
// Their published declarations target markdown-it, while Valaxy's runtime uses
// the compatible MarkdownExit implementation for async rendering.
const attrsPluginCompat = attrsPlugin as unknown as (md: MarkdownRenderer, options: Parameters<typeof attrsPlugin>[1]) => void
const groupIconMdPluginCompat = groupIconMdPlugin as unknown as (md: MarkdownRenderer, options: Parameters<typeof groupIconMdPlugin>[1]) => void
const sfcPluginCompat = sfcPlugin as unknown as (md: MarkdownRenderer, options: SfcPluginOptions) => void

export function setupMarkdownPageMetadata(md: MarkdownRenderer, options?: ResolvedValaxyOptions) {
  setupPageMetadata(md, options?.config.markdown?.headers)
}

export async function setupMarkdownPlugins(
  md: MarkdownRenderer,
  options?: ResolvedValaxyOptions,
  base: MarkdownBase = options?.config.vite?.base || '/',
  components?: ComponentsPluginAPI['getComponentNameMap'],
) {
  const mdOptions = options?.config.markdown || {}
  const siteConfig: UserSiteConfig = options?.config.siteConfig || {}
  const cssI18n = isCssI18nEnabled(options?.config)
  const languages = resolveCssI18nLanguages(options?.config)
  const resolveBase = createMarkdownBaseResolver(base)

  if (mdOptions.preConfig)
    mdOptions.preConfig(md)

  // custom plugins
  md.use(highlightLinePlugin)
    .use(preWrapperPlugin, { siteConfig })
    .use(snippetPlugin, options?.userRoot ?? '')
    .use(containerPlugin, {
      ...mdOptions?.container,
      cssI18n,
      languages,
      getCssI18nConfig: () => ({
        enabled: isCssI18nEnabled(options?.config),
        languages: resolveCssI18nLanguages(options?.config),
      }),
      blocks: {
        ...mdOptions.blocks,
        ...mdOptions.container?.blocks,
      },
    })
    .use(
      linkPlugin,
      {
        target: '_blank',
        rel: 'noreferrer',
        ...mdOptions.externalLinks,
      },
      resolveBase,
    )
    .use(imagePlugin, { altFallback: options?.config.features?.imageAltFallback === true })

  // ref vitepress
  md.use(lineNumberPlugin, mdOptions.lineNumbers)

  // conflict with {% %}
  // 3rd party plugins
  if (!mdOptions.attrs?.disable)
    md.use(attrsPluginCompat, mdOptions.attrs)

  setupEmojiAndFootnotes(md)
  md.use(footnoteTooltipPlugin)
  setupAnchors(md, mdOptions.anchor)
  md.use(sfcPluginCompat, { ...mdOptions.sfc })
  setupToc(md, mdOptions.toc)

  // Math rendering: MathJax or KaTeX (mutually exclusive, MathJax takes priority)
  if (isMathJaxEnabled(options?.config)) {
    try {
      const mathPlugin = await import('markdown-it-mathjax3')
      const mathjaxPlugin = mathPlugin.default ?? mathPlugin
      mathjaxPlugin(md, {
        ...(mdOptions.mathjax || {}),
      })
      // Add v-pre to prevent Vue from processing MathJax SVG output
      const origMathInline = md.renderer.rules.math_inline!
      md.renderer.rules.math_inline = function (...args) {
        return mapRenderResult(
          origMathInline.apply(this, args),
          html => html.replace(/^<mjx-container /, '<mjx-container v-pre '),
        )
      }
      const origMathBlock = md.renderer.rules.math_block!
      md.renderer.rules.math_block = function (...args) {
        return mapRenderResult(
          origMathBlock.apply(this, args),
          html => html.replace(/^<mjx-container /, '<mjx-container v-pre tabindex="0" '),
        )
      }
    }
    catch {
      throw new Error(
        'You need to install `markdown-it-mathjax3` to use MathJax. '
        + 'Run: pnpm add markdown-it-mathjax3',
      )
    }
  }
  else if (isKatexPluginNeeded(options?.config)) {
    md.use(Katex, {
      katexOptions: mdOptions.katex,
      globalEnabled: options?.config?.features?.katex !== false,
    })
  }

  const vanillaLazyload = options?.config.siteConfig.vanillaLazyload || { enable: false }
  setupFigures(md, {
    ...(vanillaLazyload.enable ? { classes: 'lazy' } : {}),
    ...mdOptions.imageFigures,
  })

  md.use(TaskLists)

  // Save the fence rule before groupIconMdPlugin wraps it
  const fenceBeforeGroupIcon = md.renderer.rules.fence!

  md.use(groupIconMdPluginCompat, {
    titleBar: { includeSnippet: true },
  })

  // Patch: groupIconMdPlugin wraps fence result in template literals,
  // which converts Promise<string> to "[object Promise]".
  // Re-implement its fence wrapper with async awareness.
  // markdown-exit's fence rule may return Promise<string> for async highlight.
  // Type-assert because markdown-it's RenderRule type doesn't account for this.
  md.renderer.rules.fence = ((...args: Parameters<typeof fenceBeforeGroupIcon>) => {
    const [tokens, idx] = args
    const token = tokens[idx]

    // Detect if we're inside a code-group
    let isOnCodeGroup = false
    for (let i = idx - 1; i >= 0; i--) {
      if (tokens[i].type === 'container_code-group_open') {
        isOnCodeGroup = true
        break
      }
      if (tokens[i].type === 'container_code-group_close')
        break
    }

    const title = token.info.match(/\[((?:[^[\]]|\[[^[\]]*\])*)\]/)
    const isIncludedSnippet = true // titleBar.includeSnippet

    if (!isOnCodeGroup && title && (!(token as any).src || isIncludedSnippet)) {
      const namedIconMatchRegex = /(?:^|\s)icon:([\w-]+)(?:\s|$)/
      const namedIconMatch = title[1].match(namedIconMatchRegex)
      const innerResult = fenceBeforeGroupIcon(...args)

      const titleText = namedIconMatch ? title![1].replace(namedIconMatch[0], '') : title![1]
      const wrap = (code: string) =>
        `<div class="vp-code-block-title">\n      <div class="vp-code-block-title-bar">\n          <span class="vp-code-block-title-text" data-title="${md.utils.escapeHtml(title![1])}">${md.utils.escapeHtml(titleText)}</span>\n      </div>\n        ${code}\n      </div>\n      `

      return isPromiseLike(innerResult)
        ? (innerResult as unknown as Promise<string>).then(wrap)
        : wrap(innerResult as string)
    }

    // Non-title case: pass through
    return fenceBeforeGroupIcon(...args)
  }) as typeof fenceBeforeGroupIcon

  md.use(mermaidMigrationPlugin, options)
  md.use(demoPlugin, components)

  if (mdOptions.config)
    mdOptions.config(md)

  return md
}
