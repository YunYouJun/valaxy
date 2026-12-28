import type { KatexOptions } from 'katex'
import katex from 'katex'
import { setupMathTokens } from './math'

// Register mhchem extension for chemical equations (\ce, \pu, etc.)
import 'katex/contrib/mhchem'

export interface KatexPluginOptions {
  katexOptions?: KatexOptions
  /**
   * Whether KaTeX is globally enabled.
   * - `true`: all pages render KaTeX by default, unless `frontmatter.katex: false`
   * - `false`: no pages render KaTeX by default, unless `frontmatter.katex: true`
   * @default true
   */
  globalEnabled?: boolean
}

/**
 * Check if KaTeX should render for the current page based on global config and frontmatter.
 */
function shouldRenderKatex(env: any, globalEnabled: boolean): boolean {
  const fm = env?.frontmatter
  if (fm && typeof fm.katex === 'boolean')
    return fm.katex
  return globalEnabled
}

export default function math_plugin(md: any, options?: KatexPluginOptions) {
  const katexOptions: KatexOptions = options?.katexOptions || {}
  const globalEnabled = options?.globalEnabled !== false

  // set KaTeX as the renderer for markdown-it-simplemath
  const katexInline = function (latex: string) {
    katexOptions.displayMode = false
    try {
      return katex.renderToString(latex, katexOptions)
    }
    catch (error) {
      if (katexOptions.throwOnError) {
        throw error
      }
      console.warn(error)
      return latex
    }
  }

  const inlineRenderer = function (tokens: any, idx: number, _options: any, env: any) {
    if (!shouldRenderKatex(env, globalEnabled))
      return `$${tokens[idx].content}$`
    return katexInline(tokens[idx].content)
  }

  const katexBlock = function (latex: string) {
    katexOptions.displayMode = true
    try {
      return `<p>${katex.renderToString(latex, katexOptions)}</p>`
    }
    catch (error) {
      if (katexOptions.throwOnError) {
        throw error
      }
      console.warn(error)
      return latex
    }
  }

  const blockRenderer = function (tokens: any, idx: number, _options: any, env: any) {
    if (!shouldRenderKatex(env, globalEnabled))
      return `$$${tokens[idx].content}$$\n`
    return `${katexBlock(tokens[idx].content)}\n`
  }

  setupMathTokens(md)
  md.renderer.rules.math_inline = inlineRenderer
  md.renderer.rules.math_block = blockRenderer
}
