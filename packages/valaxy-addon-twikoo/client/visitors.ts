import type { ComputedRef } from 'vue'
import type { Router } from 'vue-router'
import type { TwikooOptions } from '../types'
import { isClient, useMounted } from '@vueuse/core'
import { useFrontmatter, usePostTitle, useSiteConfig } from 'valaxy'
import { computed, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { loadTwikooScript } from './script'

export type { TwikooScript } from './script'
export { loadTwikooScript }

export function isTwikooLocalHost(hostname: string = isClient ? window.location.hostname : '') {
  return ['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '::1'].includes(hostname)
}

type VisitRequests = Map<string, Promise<number | undefined>>
const routerVisits = new WeakMap<Router, VisitRequests>()

function currentVisit(router: Router): VisitRequests {
  let visit = routerVisits.get(router)
  if (!visit) {
    visit = new Map()
    routerVisits.set(router, visit)
    // Follow navigation even when the destination has no counter component.
    router.afterEach((to, from, failure) => {
      if (!failure && to.path !== from.path)
        routerVisits.set(router, new Map())
    })
  }
  return visit
}

function snapshotPath(path: string) {
  switch (path) {
    case 'location.pathname':
    case 'window.location.pathname':
      return window.location.pathname
    case 'location.href':
    case 'window.location.href':
      return window.location.href
    default:
      return path
  }
}

/** Twikoo reads and increments in the same request. Share the result for this visit. */
export async function getTwikooVisitorsCount(
  options: TwikooOptions,
  { path, scriptSrc, title }: { path: string, scriptSrc: string, title?: string },
  visit: VisitRequests = new Map(),
): Promise<number | undefined> {
  if (!isClient)
    return undefined

  const request = {
    envId: options.envId,
    region: options.region,
    funcName: options.funcName,
    path: snapshotPath(path),
    href: window.location.href,
    title: title || document.title,
  }
  const api = await loadTwikooScript(scriptSrc)
  if (!api?.getVisitorsCount)
    return undefined

  const key = JSON.stringify([request.envId, request.region, request.funcName, request.path])
  let count = visit.get(key)
  if (!count) {
    count = api.getVisitorsCount(request).then((counter) => {
      const time = counter?.time
      return typeof time === 'number' && Number.isFinite(time) ? time : undefined
    })
    visit.set(key, count)
  }
  return count
}

/** Article visitors, including when the comments are lazy-loaded. */
export function useTwikooVisitors(options: ComputedRef<TwikooOptions | undefined>, version = 'latest') {
  const siteConfig = useSiteConfig()
  const route = useRoute()
  const router = useRouter()
  const title = usePostTitle(useFrontmatter())
  const mounted = useMounted()
  const count = shallowRef<number>()

  const scriptSrc = computed(() => `${siteConfig.value.cdn.prefix}twikoo@${version}/dist/twikoo.all.min.js`)
  const counterOptions = computed(() => {
    const config = options.value
    if (config?.visitors && config.envId) {
      const { envId, region, funcName, path } = config
      return { envId, region, funcName, path }
    }
  })

  watch(
    [mounted, () => route.path, scriptSrc, counterOptions],
    async ([ready, routePath, src, config], _prev, onCleanup) => {
      count.value = undefined
      if (!ready || !config || isTwikooLocalHost())
        return

      let active = true
      onCleanup(() => {
        active = false
      })
      try {
        const visitors = await getTwikooVisitorsCount(config, {
          path: config.path || routePath,
          title: title.value,
          scriptSrc: src,
        }, currentVisit(router))
        if (active)
          count.value = visitors
      }
      catch {
        // A failed counter response may already have incremented on the server.
      }
    },
    { flush: 'post' },
  )

  return count
}
