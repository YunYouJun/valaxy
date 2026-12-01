import type { ComputedRef } from 'vue'
import type { TwikooOptions } from '../types'
import type { TwikooScript } from './script'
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
  shallowRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { useAddonTwikoo } from './options'
import { loadTwikooScript } from './script'

/**
 * A simple, safe, free comment system.
 * @public
 * @see https://github.com/imaegoo/twikoo
 * @see https://twikoo.js.org/
 * @param options
 */
export function useTwikoo(options: ComputedRef<TwikooOptions | undefined>, version = 'latest') {
  const siteConfig = useSiteConfig()
  const cdnPrefix = computed(() => siteConfig.value.cdn.prefix)
  const scriptSrc = computed(() => `${cdnPrefix.value}twikoo@${version}/dist/twikoo.all.min.js`)

  const route = useRoute()
  const { locale } = useI18n()

  const hasInstance = !!getCurrentInstance()
  const isMounted = ref(!hasInstance)
  let disposed = false
  const sdk = shallowRef<TwikooScript>()

  /**
   * init twikoo
   */
  function initTwikoo(api: TwikooScript, twikooOptions: TwikooOptions) {
    if (!isClient || disposed || !isMounted.value)
      return

    const resolvedOptions = {
      ...twikooOptions,
      el: twikooOptions.el ?? '.comment #tcomment',
      lang: twikooOptions.lang ?? locale.value,
      path: twikooOptions.path ?? route.path,
    }

    const targetEl = typeof resolvedOptions.el === 'string'
      ? document.querySelector(resolvedOptions.el)
      : resolvedOptions.el
    if (!targetEl)
      return

    return api.init?.(resolvedOptions)
  }

  const cleanupLifecycle = () => {
    disposed = true
    isMounted.value = false
    sdk.value = undefined
  }

  if (hasInstance) {
    onMounted(() => {
      if (!disposed)
        isMounted.value = true
    })
    onUnmounted(cleanupLifecycle)
  }
  else if (getCurrentScope()) {
    onScopeDispose(cleanupLifecycle)
  }

  watch(
    [isMounted, scriptSrc],
    ([mounted, src], _prev, onCleanup) => {
      if (!isClient || !mounted || disposed)
        return

      let cancelled = false
      sdk.value = undefined

      onCleanup(() => {
        cancelled = true
        sdk.value = undefined
      })
      void loadTwikooScript(src, onCleanup).then((api) => {
        if (cancelled || disposed || !isMounted.value || !api?.init)
          return
        sdk.value = api
      })
    },
    { immediate: true },
  )

  watch(
    [sdk, () => route.path, locale, options],
    ([api, , , config]) => {
      if (api && config)
        void initTwikoo(api, config)
    },
    { deep: true, flush: 'post' },
  )
}

export function useTwikooWithOptions(version = 'latest') {
  const addonTwikoo = useAddonTwikoo()
  const options = computed(() => addonTwikoo.value?.options)
  useTwikoo(options, version)
}
