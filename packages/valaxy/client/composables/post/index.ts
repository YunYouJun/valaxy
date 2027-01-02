import type { Post, SiteConfig } from 'valaxy'
import type { ComputedRef } from 'vue'
import type { CollectionConfig } from '../../types'
import { orderByMeta, useSiteConfig } from 'valaxy'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import collections from '#valaxy/blog/collections'
import { toTimestamp } from '../../../shared/utils/date'
import { useRouterStore } from '../../stores'
import { isLocaleKey, stripLocalePrefix, tObject } from '../../utils'
import { filterAndSortPosts } from './filter'

export { filterAndSortPosts } from './filter'
export * from './usePagination'
export * from './usePrevNext'

export function usePostTitle(post: ComputedRef<Post>) {
  const { t, locale } = useI18n()
  return computed(() => {
    const title = tObject(post.value.title || '', locale.value)
    if (typeof title === 'string' && isLocaleKey(title))
      return t(stripLocalePrefix(title))
    return title
  })
}

/**
 * get all page in 'pages' folder
 */
export function usePageList() {
  const siteConfig = useSiteConfig()
  const routerStore = useRouterStore()

  return computed<Post[]>(() => {
    const excludePages = ['/:..all', '/:all(.*)*', '/', '/:path(.*)']
    const routes = routerStore.routes
      // Exclude alias routes (e.g. abbrlink) to avoid duplicate entries
      // router.getRoutes() returns alias routes as separate RouteRecordNormalized
      // entries with aliasOf pointing to the original record
      .filter(i => !i.aliasOf)
      .filter(i => i.name)
      .filter(i => i.meta)
      .filter(i => i.meta!.frontmatter)
      // Keep this safety net consistent with the router publishing policy.
      // In dev, they remain in the router so they can be previewed.
      .filter((i) => {
        if (import.meta.env.DEV || siteConfig.value.publishing?.drafts)
          return true
        const draft = i.meta!.frontmatter!.draft
        return !(draft === undefined ? siteConfig.value.frontmatter?.draft : draft)
      })
      .filter(i => i.path && !excludePages.includes(i.path))
      .map((i) => {
        return { path: i.path, excerpt: i.meta!.excerpt, ...i.meta!.frontmatter || {} } as Post
      })

    // Sort by `top` so pages with higher `top` values appear first.
    // This ensures frontmatter `top` affects ordering in sidebars and categories.
    routes.sort((a, b) => (b.top || 0) - (a.top || 0))

    return routes
  })
}

/**
 * Merge collapsed collections into the post list.
 * For collapsed collections, add a single synthetic entry representing the
 * collection, using the latest article's date for sorting.
 */
export function mergeCollapsedCollections(
  posts: Post[],
  allPages: Post[],
  collectionConfigs: CollectionConfig[],
  siteConfig: SiteConfig,
): Post[] {
  const collapsedCollections = collectionConfigs.filter(c => c.collapse !== false)

  if (collapsedCollections.length === 0)
    return posts

  // Pre-index collection pages by key in a single pass
  const collectionPagesMap = new Map<string, Post[]>()
  for (const p of allPages) {
    if (!p.path?.startsWith('/collections/') || !p.date)
      continue
    const parts = p.path.split('/')
    // path format: /collections/{key}/{slug}
    if (parts.length < 4 || !parts[3] || p.path.endsWith('/'))
      continue
    const colKey = parts[2]
    if (!collectionPagesMap.has(colKey))
      collectionPagesMap.set(colKey, [])
    collectionPagesMap.get(colKey)!.push(p)
  }

  const collectionEntries: Post[] = []
  for (const col of collapsedCollections) {
    if (!col.key)
      continue

    const colPages = collectionPagesMap.get(col.key) || []

    if (colPages.length === 0)
      continue

    // Find latest updated article for sort position
    let latest = colPages[0]
    let latestTime = toTimestamp(latest.updated || latest.date, siteConfig.timezone)
    for (let i = 1; i < colPages.length; i++) {
      const candidate = colPages[i]
      const candidateTime = toTimestamp(candidate.updated || candidate.date, siteConfig.timezone)
      if (candidateTime > latestTime) {
        latest = candidate
        latestTime = candidateTime
      }
    }

    // Create synthetic post entry representing the collapsed collection
    collectionEntries.push({
      title: col.title || latest.title,
      path: `/collections/${col.key}/`,
      cover: col.cover || latest.cover,
      date: latest.date,
      updated: latest.updated,
      categories: col.categories || latest.categories,
      tags: col.tags || latest.tags,
      _collection: col,
    })
  }

  if (collectionEntries.length === 0)
    return posts

  function sortBySiteConfigOrderBy(entries: Post[]) {
    return orderByMeta(entries, siteConfig.orderBy, true, siteConfig.timezone)
  }

  // Re-sort only when collection entries were actually added
  // to preserve the topPosts-first ordering from filterAndSortPosts
  const topPosts = posts.filter(i => i.top)
  const otherPosts = posts.filter(i => !i.top)
  const mergedOther = sortBySiteConfigOrderBy([...otherPosts, ...collectionEntries])
  return [...topPosts, ...mergedOther]
}

/**
 * get post list in 'pages/posts' folder
 */
export function usePostList(params: {
  type?: string
} = {}) {
  const siteConfig = useSiteConfig()
  const pageList = usePageList()
  return computed(() => {
    return filterAndSortPosts(pageList.value, siteConfig.value, params)
  })
}

/**
 * Get post list merged with collapsed collection entries.
 * Collapsed collections are represented by a single synthetic entry
 * (card) that is appended and re-sorted with the existing posts.
 *
 * @experimental
 */
export function usePostListWithCollections(params: {
  type?: string
} = {}) {
  const siteConfig = useSiteConfig()
  const pageList = usePageList()

  return computed(() => {
    const posts = filterAndSortPosts(pageList.value, siteConfig.value, params)
    return mergeCollapsedCollections(posts, pageList.value, collections as CollectionConfig[], siteConfig.value)
  })
}
