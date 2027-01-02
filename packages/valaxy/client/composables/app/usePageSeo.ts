import type { PageData } from '../../../types'
import type { ValaxyData } from '../../app/data'
import { computed, hasInjectionContext, inject } from 'vue'
import { useRoute } from 'vue-router'
import { isNoindexPaginationPath, openGraphType, pickPageShareImage, pickShareImage } from '../../../shared/seo'
import { useSiteConfig } from '../../config'
import { dataSymbol } from '../../symbols'
import { resolveSiteUrl } from '../../utils/path'
import { resolveCanonicalPath, resolveShareImage } from '../../utils/seo'
import { useFrontmatter } from '../common'
import { useValaxyI18n } from '../locale'

function asText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

/**
 * Description, canonical URL, share image, and Open Graph type for the current page.
 * A page without frontmatter `description` uses the plain-text excerpt prepared at build time.
 */
export function usePageSeo() {
  const fm = useFrontmatter()
  const route = useRoute()
  const siteConfig = useSiteConfig()
  const data = (hasInjectionContext() && dataSymbol)
    ? inject<ValaxyData | undefined>(dataSymbol, undefined)
    : undefined
  const { $t, $tO } = useValaxyI18n()

  const description = computed(() => {
    const pageData = data?.page.value ?? (route as unknown as { data?: PageData }).data
    return asText($tO(fm.value.description))
      || asText(pageData?.seoDescription)
      || asText(route.meta.seoDescription)
      || asText($t(siteConfig.value.description))
  })

  const routePath = computed(() => resolveCanonicalPath(route))
  const pagePath = computed(() => {
    const explicitCanonical = asText(fm.value.canonical)
    if (explicitCanonical)
      return explicitCanonical
    // `/page/1` is the same document as the homepage.
    const normalized = route.path.length > 1 ? route.path.replace(/\/+$/, '') : route.path
    if (siteConfig.value.seo?.pagination !== 'index' && normalized === '/page/1')
      return '/'
    return routePath.value
  })
  const pageUrl = computed(() => resolveSiteUrl(siteConfig.value.url, pagePath.value))
  const image = computed(() => {
    const pageImage = pickPageShareImage(fm.value)
    if (pageImage)
      return resolveShareImage(siteConfig.value.url, routePath.value, pageImage)
    const siteImage = pickShareImage([siteConfig.value.seo?.ogImage])
    return siteImage ? resolveShareImage(siteConfig.value.url, '/', siteImage) : undefined
  })
  const noindex = computed(() => {
    if (siteConfig.value.seo?.pagination === 'index')
      return false
    return isNoindexPaginationPath(route.path)
  })
  const type = computed(() => openGraphType(route.path, route.meta.layout))

  return { description, routePath, pagePath, pageUrl, image, type, noindex }
}
