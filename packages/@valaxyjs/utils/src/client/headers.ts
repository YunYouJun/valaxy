import type { MenuItem } from '../types'

/**
 * @ref vitepress src/client/theme-default/composables/outline.ts
 */
// cached list of anchor elements from resolveHeaders
export const resolvedHeaders: { element: HTMLHeadElement, link: string }[] = []

export interface GetHeadersOptions {
  range?: number | [number, number] | 'deep' | { level: [number, number] }
  selector?: string
  filter?: (el: Element) => boolean
}

export interface FilterOutlineHeadersOptions {
  enabled?: boolean
  languages?: string[]
}

function isControlledLangElement(
  lang: string,
  hasMarker: boolean,
  matchesLegacyTag: boolean,
  allowedLangs: Set<string> | null,
): boolean {
  if (!lang)
    return false
  if (hasMarker)
    return true
  if (!matchesLegacyTag)
    return false
  return !allowedLangs || allowedLangs.has(lang)
}

function isHeaderHiddenByLocale(
  item: MenuItem,
  normalizedLocale: string | undefined,
  allowedLangs: Set<string> | null,
): boolean {
  if (!normalizedLocale)
    return false

  const localeIsConfigured = !allowedLangs || allowedLangs.has(normalizedLocale)

  const el = item.element
  if (el) {
    const mdBody = el.closest?.('.markdown-body')
    const docRoot = el.ownerDocument?.documentElement
    const docBody = el.ownerDocument?.body
    let cur: Element | null = el
    while (cur && cur !== mdBody && cur !== docBody && cur !== docRoot) {
      const rawLang = cur === el
        ? (item.lang || cur.getAttribute('lang') || '')
        : (cur.getAttribute('lang') || '')
      const curLang = rawLang.trim().toLowerCase()
      const controlled = isControlledLangElement(
        curLang,
        cur.hasAttribute?.('data-valaxy-i18n') ?? false,
        cur.matches?.('h1, h2, h3, h4, h5, h6, div, span') ?? false,
        allowedLangs,
      )
      if (controlled && (!localeIsConfigured || curLang !== normalizedLocale))
        return true
      cur = cur.parentElement
    }
    return false
  }

  const itemLang = (item.lang || '').trim().toLowerCase()
  return Boolean(itemLang && (!allowedLangs || allowedLangs.has(itemLang)) && (!localeIsConfigured || itemLang !== normalizedLocale))
}

/**
 * Filter outline headers by the active locale when single-page CSS i18n is enabled.
 *
 * - Explicit `[data-valaxy-i18n][lang]` elements/containers are always filtered by locale.
 * - Unmarked legacy tags (`h1`–`h6`, `div`, `span`) are filtered only when their `lang`
 *   belongs to configured `languages` (if provided), preserving ordinary foreign-language
 *   HTML sections such as `<section lang="fr">` or `<h2 lang="ja">`.
 * - Walks all ancestors up to `.markdown-body` so a heading with an unconfigured `lang`
 *   inside a hidden language wrapper is still excluded.
 */
export function filterOutlineHeadersByLocale(
  headers: MenuItem[],
  locale?: string,
  options?: FilterOutlineHeadersOptions,
): MenuItem[] {
  if (options?.enabled === false)
    return headers

  const result: MenuItem[] = []
  const normalizedLocale = locale?.trim().toLowerCase()
  const allowedLangs = options?.languages
    ? new Set(options.languages.map(lang => lang.trim().toLowerCase()).filter(Boolean))
    : null

  for (const item of headers) {
    const children = item.children?.length
      ? filterOutlineHeadersByLocale(item.children, locale, options)
      : item.children

    if (isHeaderHiddenByLocale(item, normalizedLocale, allowedLangs)) {
      if (children?.length)
        result.push(...children)
      continue
    }

    result.push(children !== item.children ? { ...item, children } : item)
  }

  return result
}

export function buildTree(data: MenuItem[], min: number, max: number): MenuItem[] {
  resolvedHeaders.length = 0

  const result: MenuItem[] = []
  const stack: (MenuItem | { level: number, shouldIgnore: true })[] = []

  data.forEach((item) => {
    const node = { ...item, children: [] }
    let parent = stack.at(-1)

    while (parent && parent.level >= node.level) {
      stack.pop()
      parent = stack.at(-1)
    }

    if (
      node.element.classList.contains('ignore-header')
      || (parent && 'shouldIgnore' in parent)
    ) {
      stack.push({ level: node.level, shouldIgnore: true })
      return
    }

    if (node.level > max || node.level < min)
      return
    resolvedHeaders.push({ element: node.element, link: node.link })

    if (parent)
      parent.children!.push(node)
    else result.push(node)

    stack.push(node)
  })

  return result
}

export function addToParent(
  currIndex: number,
  headers: MenuItem[],
  levelsRange: [number, number],
) {
  if (currIndex === 0)
    return true

  const currentHeader = headers[currIndex]
  for (let index = currIndex - 1; index >= 0; index--) {
    const header = headers[index]

    if (
      header.level < currentHeader.level
      && header.level >= levelsRange[0]
      && header.level <= levelsRange[1]
    ) {
      header.children ??= []
      header.children.push(currentHeader)
      return false
    }
  }

  return true
}

export function resolveHeaders(
  headers: MenuItem[],
  range: GetHeadersOptions['range'] = [2, 4],
) {
  const levelsRange
    = (typeof range === 'object' && !Array.isArray(range)
      ? range.level
      : range) || 2

  const [high, low]: [number, number]
    = typeof levelsRange === 'number'
      ? [levelsRange, levelsRange]
      : levelsRange === 'deep'
        ? [2, 6]
        : levelsRange

  return buildTree(headers, high, low)
}

export function serializeHeader(h: Element): string {
  let ret = ''
  for (const node of [...h.childNodes]) {
    if (node.nodeType === 1) {
      if (
        (node as Element).classList.contains('VABadge')
        || (node as Element).classList.contains('header-anchor')
      ) {
        continue
      }

      ret += node.textContent
    }
    else if (node.nodeType === 3) {
      ret += node.textContent
    }
  }
  return ret.trim()
}

// el => el.id && el.hasChildNodes()
/**
 * get headers from document directly
 */
export function getHeaders(options: GetHeadersOptions = {
  range: [2, 4],
  selector: '.markdown-body',
}) {
  const mdBodySelector = options.selector || '.markdown-body'
  // when transition, the markdown-body will be two
  // the first is the old one, the last is the new one
  const markdownBodyElements = document.querySelectorAll(mdBodySelector) as NodeListOf<HTMLElement>
  const markdownBody = [...markdownBodyElements].at(-1)
  const headers = [...markdownBody?.querySelectorAll(`${mdBodySelector} :where(h1,h2,h3,h4,h5,h6)`) || []]
    .filter(el => options.filter ? options.filter(el) : true)
    .map((el) => {
      const level = Number(el.tagName[1])
      return {
        element: el as HTMLHeadElement,
        title: serializeHeader(el),
        link: `#${el.id}`,
        level,
        lang: (el as HTMLElement).lang,
      }
    })

  return resolveHeaders(headers, options.range)
}
