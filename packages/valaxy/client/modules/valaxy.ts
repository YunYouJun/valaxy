import type { DefaultTheme, ValaxyConfig } from 'valaxy/types'

/*
 * All i18n resources specified in the plugin `include` option can be loaded
 * at once using the import syntax
 *
 * Not support ssr https://github.com/intlify/bundle-tools/issues/78
 */
// import messages from '@intlify/unplugin-vue-i18n/messages'

import type { ComputedRef } from 'vue'
import type { Router } from 'vue-router'
import type { PageDataPayload } from '../../types'
import type { ValaxySSGContext } from '../setups'
import { useStorage } from '@vueuse/core'
import { nextTick, watch } from 'vue'
import { createI18n } from 'vue-i18n'
import { collectSupportedLocales, resolveSupportedLocale } from '../../shared/utils/i18n'
import { isSamePagePath } from '../utils/path'

// @ts-expect-error virtual
import valaxyMessages from '/@valaxyjs/locales'

// Import i18n resources
// https://vitejs.dev/guide/features.html#glob-import
//
// Don't need this? Try vitesse-lite: https://github.com/antfu/vitesse-lite
// const messages = Object.fromEntries(
//   Object.entries(
//     import.meta.globEager('../locales/*.y(a)?ml'))
//     .map(([key, value]) => {
//       const yaml = key.endsWith('.yaml')
//       return [key.slice(11, yaml ? -5 : -4), value.default]
//     }),
// )

// import zh from '../../../../../demo/yun/locales/zh-CN.yml'
// import en from '../../../../../demo/yun/locales/en.yml'

function shouldHotReload(payload: PageDataPayload): boolean {
  return isSamePagePath(payload.path, location.pathname, import.meta.env.BASE_URL)
}

// init i18n, by valaxy config
export const i18n = createI18n({
  legacy: false,
  locale: '',
  messages: valaxyMessages,
  // use key
  missingWarn: false,
})

export async function install({ app, router }: ValaxySSGContext, config: ComputedRef<ValaxyConfig<DefaultTheme.Config>>) {
  const defaultLang = config?.value.siteConfig.lang || 'en'

  // During SSR/SSG build **and** the initial client hydration pass we must
  // keep the locale at `defaultLang` so that the rendered HTML matches on
  // both sides — no hydration mismatch for any i18n-dependent attribute
  // (title, class, text content, etc.).
  //
  // The stored user preference is restored **after** hydration is complete
  // (router.isReady + nextTick) so Vue can patch the DOM normally.
  i18n.global.locale.value = defaultLang

  app.use(i18n)

  router.isReady().then(async () => {
    // Wait for the hydration to finish before restoring the stored locale.
    await nextTick()

    const supportedLocales = collectSupportedLocales(
      defaultLang,
      config.value.siteConfig.languages,
      config.value.runtimeConfig.cssI18n?.languages,
      (config.value.themeConfig as { locales?: Record<string, { lang?: string } | undefined> })?.locales,
    )
    const storedLocale = useStorage('valaxy-locale', defaultLang)

    const applyStoredLocale = (candidate: unknown) => {
      const resolved = resolveSupportedLocale(candidate, supportedLocales, defaultLang)
      if (storedLocale.value !== resolved)
        storedLocale.value = resolved
      if (resolved !== i18n.global.locale.value)
        i18n.global.locale.value = resolved
      if (typeof document !== 'undefined')
        document.documentElement.setAttribute('lang', resolved)
    }

    // Apply the stored locale (if valid and different from default)
    applyStoredLocale(storedLocale.value)

    // Keep i18n locale in sync when the stored value changes later
    watch(storedLocale, (val) => {
      applyStoredLocale(val)
    })

    handleHMR(router)
  })
}

function handleHMR(router: Router): void {
  // update route.data on HMR updates of active page
  if (import.meta.hot) {
    let lastPayload: PageDataPayload | undefined

    import.meta.hot.on('valaxy:pageData', (payload: PageDataPayload) => {
      if (shouldHotReload(payload)) {
        lastPayload = payload
        window.$pageData = payload.pageData

        // console.log(payload.pageData.headers)
        Object.assign(router.currentRoute.value.meta, payload.pageData)
      }
    })

    // The routes HMR in `main.ts` re-navigates to the current page with a fresh
    // `meta`, which may happen after the payload above was applied.
    router.afterEach((to) => {
      if (lastPayload && shouldHotReload(lastPayload))
        Object.assign(to.meta, lastPayload.pageData)
      else
        lastPayload = undefined
    })
  }
}
