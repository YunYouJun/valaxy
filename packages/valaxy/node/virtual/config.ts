import type { RouteRecordRaw } from 'vue-router'
import type { RuntimeConfig, ValaxyAddon, ValaxyConfig } from '../../types'
import type { VirtualModuleTemplate } from './types'
import { feedFileNames } from '../../shared/seo'
import { isCssI18nEnabled, resolveCssI18nLanguages } from '../config/valaxy'
import { isProd } from '../utils/env'

export const templateConfig: VirtualModuleTemplate = {
  id: '/@valaxyjs/config',
  async getContent(options) {
    const routes = options.redirects.map<RouteRecordRaw>((redirect) => {
      return {
        path: redirect.from,
        redirect: redirect.to,
      }
    })
    const redirects = {
      useVueRouter: isProd() ? options.config.siteConfig.redirects!.useVueRouter! : true,
      redirectRoutes: routes,
    }
    const feed = options.config.modules?.rss?.enable
      ? feedFileNames(options.config.siteConfig.feed?.name)
      : undefined
    const cssI18nEnabled = isCssI18nEnabled(options.config)
    const cssI18n = {
      enable: cssI18nEnabled,
      languages: cssI18nEnabled ? resolveCssI18nLanguages(options.config) : [],
    }

    const { devtools, siteConfig, theme, themeConfig, runtimeConfig } = options.config
    const sanitizedFrontmatter = siteConfig.frontmatter
      ? Object.fromEntries(Object.entries(siteConfig.frontmatter).filter(([key]) => key !== 'password' && key !== 'gallery_password'))
      : siteConfig.frontmatter
    const publicSiteConfig = {
      ...siteConfig,
      frontmatter: sanitizedFrontmatter,
    }
    const clientRuntime = {
      ...runtimeConfig,
      redirects,
      ...(feed ? { feed } : {}),
      cssI18n,
    } satisfies RuntimeConfig
    // Keep Node-side configuration and addon resolution metadata out of production bundles.
    const config = options.mode === 'dev'
      ? { ...options.config, siteConfig: publicSiteConfig, runtimeConfig: clientRuntime }
      : {
        devtools,
        siteConfig: publicSiteConfig,
        theme,
        themeConfig,
        runtimeConfig: {
          ...clientRuntime,
          addons: Object.fromEntries(Object.entries(runtimeConfig.addons).map(([key, addon]) => {
            const { name, enable, global, props, options } = addon
            return [key, { name, enable, global, props, options } satisfies ValaxyAddon]
          })),
        },
      } satisfies ValaxyConfig

    // stringify twice for \"
    return `export default ${JSON.stringify(JSON.stringify(config))}`
  },
}
