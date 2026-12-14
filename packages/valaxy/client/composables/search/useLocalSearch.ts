import type MiniSearch from 'minisearch'
import type { Ref } from 'vue'
import { ref, shallowRef, watchEffect } from 'vue'

export interface LocalSearchResult {
  id: string
  score: number
  terms: string[]
  title: string
  titles: string[]
}

const localSearchCache = new Map<string, MiniSearch>()
const localSearchInFlight = new Map<string, Promise<MiniSearch | null>>()

/**
 * Clear module-scoped local search caches (intended for tests or index invalidation).
 */
export function clearLocalSearchCache() {
  localSearchCache.clear()
  localSearchInFlight.clear()
}

/**
 * Resolve the closest `@localSearchIndex` key for a given locale.
 */
export function resolveLocalSearchLocaleKey(
  searchIndex: Record<string, unknown>,
  locale: string,
): string | undefined {
  if (Object.hasOwn(searchIndex, locale))
    return locale
  const baseLocale = locale.split('-')[0]
  if (baseLocale && Object.hasOwn(searchIndex, baseLocale))
    return baseLocale
  if (Object.hasOwn(searchIndex, 'root'))
    return 'root'
  return Object.keys(searchIndex)[0]
}

export function useLocalSearch(query: Ref<string>) {
  const results = shallowRef<LocalSearchResult[]>([])
  const loading = ref(false)
  const miniSearch = shallowRef<MiniSearch | null>(null)
  let latestRequestId = 0

  async function load(locale = 'root') {
    const requestId = ++latestRequestId

    const cached = localSearchCache.get(locale)
    if (cached) {
      miniSearch.value = cached
      loading.value = false
      return
    }

    loading.value = true
    try {
      const searchIndex = (await import('@localSearchIndex')).default
      const indexKey = resolveLocalSearchLocaleKey(searchIndex, locale)
      if (!indexKey) {
        if (requestId === latestRequestId)
          miniSearch.value = null
        return
      }

      const resolvedCached = localSearchCache.get(indexKey)
      if (resolvedCached) {
        localSearchCache.set(locale, resolvedCached)
        if (requestId === latestRequestId)
          miniSearch.value = resolvedCached
        return
      }

      let pending = localSearchInFlight.get(indexKey)
      if (!pending) {
        pending = (async () => {
          const loader = searchIndex[indexKey]
          if (!loader)
            return null
          const mod = await loader()
          const data: string = mod.default
          const { default: MiniSearchCtor } = await import('minisearch')
          const instance = MiniSearchCtor.loadJSON(data, {
            fields: ['title', 'titles', 'text'],
            storeFields: ['title', 'titles'],
          })
          localSearchCache.set(indexKey, instance)
          return instance
        })().finally(() => {
          localSearchInFlight.delete(indexKey)
        })
        localSearchInFlight.set(indexKey, pending)
      }

      const instance = await pending
      if (instance)
        localSearchCache.set(locale, instance)
      if (requestId === latestRequestId)
        miniSearch.value = instance
    }
    finally {
      if (requestId === latestRequestId)
        loading.value = false
    }
  }

  watchEffect(() => {
    if (!miniSearch.value || !query.value.trim()) {
      results.value = []
      return
    }
    results.value = miniSearch.value.search(query.value, {
      prefix: true,
      fuzzy: 0.2,
      boost: { title: 4, text: 2, titles: 1 },
    }) as unknown as LocalSearchResult[]
  })

  return { results, loading, load }
}
