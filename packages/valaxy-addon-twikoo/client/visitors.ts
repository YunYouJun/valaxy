import type { ComputedRef } from 'vue'
import type { TwikooOptions } from '../types'
import { isClient } from '@vueuse/core'
import { useSiteConfig } from 'valaxy'
import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  onMounted,
  onScopeDispose,
  onUnmounted,
  ref,
  watch,
} from 'vue'
import { useRoute } from 'vue-router'

/**
 * The public API of the Twikoo script (`window.twikoo`).
 */
export interface TwikooScript {
  init?: (options: Record<string, any>) => unknown
  getVisitorsCount?: (options: Record<string, any>) => Promise<Record<string, any> | undefined>
}

/** Twikoo does not count local previews, keep the same list as its client. */
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1', '0.0.0.0', '::1']

/**
 * Whether the current site is previewed on a local host.
 */
export function isTwikooLocalHost(hostname: string = isClient ? window.location.hostname : ''): boolean {
  return LOCAL_HOSTNAMES.includes(hostname)
}

function getTwikooScript(): TwikooScript | undefined {
  return isClient ? (window as unknown as { twikoo?: TwikooScript }).twikoo : undefined
}

const scriptLoaders = new Map<string, Promise<TwikooScript | undefined>>()

/**
 * Load the Twikoo script once per `src` and resolve the global Twikoo API.
 *
 * The script tag is kept in the document, so the comment component
 * (`useTwikoo`) reuses it when it mounts later (e.g. lazily).
 */
export function loadTwikooScript(src: string): Promise<TwikooScript | undefined> {
  if (!isClient)
    return Promise.resolve(undefined)

  const loaded = getTwikooScript()
  if (loaded)
    return Promise.resolve(loaded)

  const pending = scriptLoaders.get(src)
  if (pending)
    return pending

  const loading = new Promise<TwikooScript | undefined>((resolve) => {
    const existing = [...document.scripts].find(script => script.getAttribute('src') === src)
    const script = existing ?? document.createElement('script')
    const created = !existing

    // Declared as functions so `settle` can reference `fail` (and vice versa).
    function settle() {
      script.removeEventListener('load', settle)
      script.removeEventListener('error', fail)
      resolve(getTwikooScript())
    }
    function fail() {
      script.removeEventListener('load', settle)
      script.removeEventListener('error', fail)
      // Drop the failed request so the next mount (or the comment component) can retry.
      scriptLoaders.delete(src)
      if (created)
        script.remove()
      resolve(undefined)
    }
    script.addEventListener('load', settle)
    script.addEventListener('error', fail)

    if (created) {
      script.src = src
      script.async = true
      document.head.append(script)
    }
  })

  scriptLoaders.set(src, loading)
  return loading
}

/**
 * Read the visitors count of a page without mounting comments.
 *
 * Twikoo increments the counter on every `COUNTER_GET` request, so this must
 * only be called once per page visit. `getVisitorsCount` requires Twikoo
 * `>= 2.0.17` (the addon loads `latest` by default).
 */
export async function getTwikooVisitorsCount(
  options: TwikooOptions,
  { path, scriptSrc }: { path: string, scriptSrc: string },
): Promise<number | undefined> {
  const twikoo = await loadTwikooScript(scriptSrc)
  if (typeof twikoo?.getVisitorsCount !== 'function')
    return undefined

  const counter = await twikoo.getVisitorsCount({
    envId: options.envId,
    region: options.region,
    path,
    title: document.title,
  })
  const time = Number(counter?.time)
  return Number.isFinite(time) ? time : undefined
}

/**
 * Reactive post visitors count (阅读量) for Twikoo.
 *
 * Enabled with the addon option `visitors: true`; disabled while previewing on
 * a local host, because Twikoo skips those visits as well.
 *
 * @example
 * ```ts
 * const options = useAddonTwikoo()
 * const count = useTwikooVisitors(computed(() => options.value?.options))
 * ```
 */
export function useTwikooVisitors(options: ComputedRef<TwikooOptions | undefined>, version = 'latest') {
  const siteConfig = useSiteConfig()
  const route = useRoute()

  const count = ref<number>()
  const hasInstance = !!getCurrentInstance()
  const isMounted = ref(!hasInstance)
  let disposed = false
  let requestId = 0
  let lastKey = ''

  const scriptSrc = computed(() => `${siteConfig.value.cdn.prefix}twikoo@${version}/dist/twikoo.all.min.js`)
  // Use the same path as `useTwikoo`, so comments and the counter share a key.
  const visitorsPath = computed(() => {
    const twikooOptions = options.value
    return twikooOptions && typeof twikooOptions.path === 'string' && twikooOptions.path
      ? twikooOptions.path
      : route.path
  })
  const enabled = computed(() => {
    const twikooOptions = options.value
    return Boolean(twikooOptions?.visitors && twikooOptions.envId)
  })

  async function syncVisitors() {
    if (!isClient || disposed || !isMounted.value || !enabled.value)
      return

    const twikooOptions = options.value
    if (!twikooOptions || isTwikooLocalHost())
      return

    const key = `${scriptSrc.value}|${visitorsPath.value}`
    if (key !== lastKey) {
      count.value = undefined
      lastKey = key
    }

    const id = ++requestId
    try {
      const visitors = await getTwikooVisitorsCount(twikooOptions, {
        path: visitorsPath.value,
        scriptSrc: scriptSrc.value,
      })
      if (!disposed && id === requestId && visitors !== undefined)
        count.value = visitors
    }
    catch {
      // Keep the previous value when the backend is unreachable.
    }
  }

  const cleanupLifecycle = () => {
    disposed = true
    isMounted.value = false
  }

  if (hasInstance) {
    onMounted(() => {
      if (disposed)
        return
      isMounted.value = true
      void syncVisitors()
    })
    onUnmounted(cleanupLifecycle)
  }
  else if (getCurrentScope()) {
    onScopeDispose(cleanupLifecycle)
  }

  watch([enabled, visitorsPath, scriptSrc], () => {
    void syncVisitors()
  })

  return count
}
