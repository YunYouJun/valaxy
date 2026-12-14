import type { VirtualModuleTemplate } from './types'
import { isCssI18nEnabled, resolveCssI18nLanguages } from '../config/valaxy'

function escapeCssAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '')
}

/**
 * Generate scoped CSS rules for single-page CSS i18n (`features.cssI18n`).
 *
 * Uses `:not(...)` hide-only selectors so matching elements preserve their native
 * `display` values (e.g. `list-item`, `table-cell`, `flex`, `inline`, `block`),
 * and scopes unmarked legacy tags (`h1`–`h6`, `div`, `span`, `.css-i18n-toc li`)
 * strictly to configured `languages` so ordinary foreign-language HTML such as
 * `<span lang="ja">` stays visible.
 */
export function generateCssI18nStyles(languages: string[]): string {
  const seen = new Set<string>()
  const valid: string[] = []
  for (const raw of languages) {
    const trimmed = raw.trim()
    if (!trimmed)
      continue
    const key = trimmed.toLowerCase()
    if (seen.has(key))
      continue
    seen.add(key)
    valid.push(trimmed)
  }

  if (valid.length === 0)
    return ''

  const escapedLanguages = valid.map(escapeCssAttrValue)
  const unsupportedHtmlSelector = `html[lang]${escapedLanguages.map(lang => `:not([lang="${lang}" i])`).join('')}`

  const rules: string[] = [
    `${unsupportedHtmlSelector} .markdown-body [data-valaxy-i18n][lang] {\n  display: none;\n}`,
    `${escapedLanguages.map(
      lang => `${unsupportedHtmlSelector} .markdown-body :is(h1, h2, h3, h4, h5, h6, div, span)[lang="${lang}" i]`,
    ).join(',\n')} {\n  display: none;\n}`,
    `${escapedLanguages.map(
      lang => `${unsupportedHtmlSelector} .css-i18n-toc li[lang="${lang}" i] > a`,
    ).join(',\n')} {\n  display: none;\n}`,
  ]

  for (const lang of escapedLanguages) {
    const otherLanguages = escapedLanguages.filter(other => other !== lang)
    const hideSelectors = [
      `html[lang="${lang}" i] .markdown-body [data-valaxy-i18n][lang]:not([lang="${lang}" i])`,
      ...otherLanguages.map(
        other => `html[lang="${lang}" i] .markdown-body :is(h1, h2, h3, h4, h5, h6, div, span)[lang="${other}" i]`,
      ),
      ...otherLanguages.map(
        other => `html[lang="${lang}" i] .css-i18n-toc li[lang="${other}" i] > a`,
      ),
    ]
    rules.push(`${hideSelectors.join(',\n')} {\n  display: none;\n}`)
  }

  return `${rules.join('\n\n')}\n`
}

export const templateCssI18n: VirtualModuleTemplate = {
  id: '/@valaxyjs/css-i18n.css',
  async getContent({ config }) {
    if (!isCssI18nEnabled(config))
      return ''

    return generateCssI18nStyles(resolveCssI18nLanguages(config))
  },
}
