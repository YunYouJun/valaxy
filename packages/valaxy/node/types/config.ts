import type Vue from '@vitejs/plugin-vue'

import type { Hookable } from 'hookable'
import type { PluginVisualizerOptions } from 'rollup-plugin-visualizer'
import type { presetAttributify, presetIcons, presetTypography, presetWind4 } from 'unocss'
import type { VitePluginConfig as UnoCSSConfig } from 'unocss/vite'

import type Markdown from 'unplugin-vue-markdown/vite'
import type { UserConfig as ViteUserConfig } from 'vite'
import type { EditableTreeNode } from 'vue-router/unplugin'
import type Router from 'vue-router/vite'
import type { DefaultTheme, PartialDeep, ValaxyConfig } from '../../types'
import type { createValaxyNode } from '../app'
import type { ComponentsOptions } from '../plugins/components'
import type { LayoutsOptions } from '../plugins/layouts'
import type { MarkdownOptions } from '../plugins/markdown/types'

import type { ValaxyAddons } from './addon'
import type { ValaxyHooks } from './hook'
import type { ContentLoader } from './loader'

import type { ResolvedValaxyOptions } from './options'

/**
 * @experimental
 * A module to load from CDN instead of bundling
 */
export interface CdnModule {
  /**
   * npm package name to externalize
   * @example 'vue'
   */
  name: string
  /**
   * Global variable name the library exposes on `window`
   * Used for mapping imports to `window[global]`
   * @example 'Vue'
   */
  global: string
  /**
   * Full CDN URL to the UMD/IIFE script
   * @example 'https://cdn.jsdelivr.net/npm/vue@3.5.0/dist/vue.global.prod.js'
   */
  url: string
  /**
   * Optional CSS URL if the module requires stylesheet
   * @example 'https://cdn.jsdelivr.net/npm/katex@0.16.0/dist/katex.min.css'
   */
  css?: string
  /**
   * Named exports to re-export from the global variable.
   * Required for libraries that use named exports (e.g., `import { ref } from 'vue'`).
   * @example ['ref', 'computed', 'watch', 'createApp']
   */
  exports?: string[]
}

export type GroupIconValue = string | { dark: string, light: string }

export interface GroupIconOptions {
  customIcon?: Record<string, GroupIconValue>
  defaultLabels?: string[]
}

export type ValaxyNodeConfig<ThemeConfig = DefaultTheme.Config> = ValaxyConfig<ThemeConfig> & ValaxyExtendConfig
export type UserValaxyNodeConfig<ThemeConfig = DefaultTheme.Config> = PartialDeep<ValaxyNodeConfig<ThemeConfig>>
/**
 * fn with options for theme config
 */
export type ValaxyConfigFn<ThemeConfig = DefaultTheme.Config> = (options: ResolvedValaxyOptions<ThemeConfig>) => ValaxyNodeConfig | Promise<ValaxyNodeConfig>
export type ValaxyConfigExport<ThemeConfig = DefaultTheme.Config> = ValaxyNodeConfig<ThemeConfig> | ValaxyConfigFn<ThemeConfig>

export interface ValaxyNode {
  version: string

  hooks: Hookable<ValaxyHooks>
  hook: ValaxyNode['hooks']['hook']

  options: ResolvedValaxyOptions
}

export interface PreviewOptions {
  /** Generate a separate static editor and embed after a successful build. Defaults to false. */
  enabled?: boolean
  /** Relative output directory below the site root. Defaults to __valaxy/preview. */
  path?: string
  /** Exact HTTP(S) parent origins, in addition to this site. No wildcards. */
  allowedOrigins?: string[]
  /** Trusted Vue components, with an explicit list of literal values for each prop. */
  components?: Record<string, { file: string, props?: Record<string, string[]> }>
}

export interface ValaxyExtendConfig {
  /** @experimental Static Markdown preview. Disabled unless enabled is true. */
  preview?: PreviewOptions

  /**
   * options for `valaxy build`
   */
  build: {
    /**
     * Don't fail builds due to dead links.
     * @zh 忽略死链
     * @default false
     */
    ignoreDeadLinks?:
      | boolean
      | 'localhostLinks'
      | (string | RegExp | ((link: string) => boolean))[]
    /**
     * Enable SSG for pagination
     * @en When enabled, it will generate pagination pages for you. `/page/1`, `/page/2`, ...
     * @zh 启用 SSG 分页，将单独构建分页页面 `/page/1`, `/page/2`, ...
     * @default false
     */
    ssgForPagination: boolean

    /**
     * @en FOUC (Flash of Unstyled Content) guard configuration.
     * Prevents layout shift on first paint by hiding the page body until
     * full CSS is loaded. Uses `body { opacity: 0 }` inline, then the
     * main stylesheet sets `body { opacity: 1 }` to reveal content.
     *
     * @zh FOUC（无样式内容闪烁）防护配置。
     * 通过在完整 CSS 加载前隐藏页面内容来防止首屏样式闪烁。
     * 内联 `body { opacity: 0 }`，完整 CSS 加载后通过 `body { opacity: 1 }` 解锁显示。
     */
    foucGuard?: {
      /**
       * @en Enable FOUC guard. When disabled, no opacity hiding or fallback
       * scripts will be injected.
       * @zh 是否启用 FOUC 防护。禁用后不会注入 opacity 隐藏及兜底脚本。
       * @default true
       */
      enabled?: boolean
      /**
       * @en Maximum wait time (ms) before force-showing the page, as a safety
       * fallback in case CSS fails to load. Set to `0` to disable the timeout
       * fallback (only `window.onload` will trigger reveal).
       * @zh 最大等待时间（毫秒），作为 CSS 加载失败时的安全兜底。
       * 设置为 `0` 可禁用超时兜底（仅依赖 `window.onload` 触发显示）。
       * @default 5000
       */
      maxDuration?: number
    }

    /**
     * @en Taxonomy i18n validation during `valaxy dev` / `valaxy build`.
     * Checks whether translated `tag.*` / `category.*` keys are consistently
     * defined across configured languages.
     *
     * @zh `valaxy dev` / `valaxy build` 期间的 taxonomy i18n 校验。
     * 用于检查 `tag.*` / `category.*` 翻译 key 是否在已配置语言中保持一致。
     */
    taxonomyI18n?: {
      /**
       * @en Validation level for taxonomy i18n checks.
       * - `'off'`: disable checks
       * - `'warn'`: print warnings and continue
       * - `'error'`: fail validation after reporting all issues
       *
       * @zh taxonomy i18n 校验级别。
       * - `'off'`：关闭检查
       * - `'warn'`：输出 warning 并继续流程
       * - `'error'`：输出所有问题后以错误结束
       *
       * @default 'warn'
       */
      level?: 'off' | 'warn' | 'error'
    }
  }

  /**
   * @experimental
   * Deploy to gh-pages/remote server
   */
  deploy: {
    /**
     * @zh 部署类型
     * @en deploy type
     */
    type?: 'gh-pages' | 'remote'
  }

  /**
   * internal modules
   */
  modules: {
    rss: {
      /**
       * enable rss
       */
      enable: boolean
      /**
       * @zh 全文输出
       * @en full text output
       * @default false
       */
      fullText: boolean
      /**
       * @zh 使用构建产物中的图片 URL，兼容从旧版构建 HTML 中提取路径
       * @en Use emitted image URLs, falling back to rendered HTML for older builds
       * @default true
       */
      extractImagePathsFromHTML: boolean
    }
  }

  /**
   * Markdown Feature
   */
  features: {
    /**
     * enable katex for global
     *
     * - `true` (default): all pages render KaTeX, unless `frontmatter.katex: false`
     * - `false`: no pages render KaTeX by default, but individual pages can opt-in via `frontmatter.katex: true`
     *
     * @see [Example | Valaxy](https://valaxy.site/examples/math)
     * @see https://katex.org/
     * @default true
     */
    katex: boolean
    /**
     * @description:en-US Auto-extract the first image from markdown content for Open Graph fallback
     * @description:zh-CN 自动从 Markdown 内容中提取第一张图片，作为 Open Graph 的回退图片
     * @default true
     */
    extractFirstImage: boolean
    /**
     * @description:en-US Fill an empty Markdown image alt from a readable filename. Opt-in so decorative `alt=""` images remain untouched by default; hashes and generic camera/screenshot names still stay empty.
     * @description:zh-CN 用可读的文件名为没有 alt 的 Markdown 图片补上说明。默认关闭以保留装饰图 `alt=""` 的语义；开启后哈希和通用截图文件名仍会留空。
     * @default false
     */
    imageAltFallback: boolean
    /**
     * @description:en-US Enable single-page CSS i18n (`::: zh-CN` / `::: en` fenced containers and CSS `lang` visibility switching). Default `true` in v1.x for backward compatibility (planned default `false` in v2.0). Set `false` for single-language sites or path-based multilingual sites.
     * @description:zh-CN 启用单页 CSS 国际化（`::: zh-CN` / `::: en` 容器块与基于 CSS `lang` 的显隐切换）。v1.x 为保持向后兼容默认 `true`（计划在 v2.0 改为默认 `false`）；单语站点或分路径多语言站点建议设为 `false`。
     * @default true
     */
    cssI18n: boolean
  }

  /**
   * Enable MathJax3 math rendering (aligned with VitePress `markdown.math`).
   *
   * When enabled, MathJax3 will be used via `markdown-it-mathjax3` to render
   * math formulas as self-contained SVG — no external CSS or fonts required.
   *
   * - `features.katex` and `math` are **mutually exclusive**.
   * - When `math` is enabled, `features.katex` is automatically ignored.
   * - `math` requires installing `markdown-it-mathjax3`: `pnpm add markdown-it-mathjax3`
   *
   * @see https://www.mathjax.org/
   * @default false
   */
  math: boolean
  /**
   * vite.config.ts options
   * @see https://vite.dev/
   */
  vite?: ViteUserConfig
  /**
   * @vitejs/plugin-vue options
   * @see https://github.com/vitejs/vite-plugin-vue/blob/main/packages/plugin-vue/README.md
   */
  vue?: Parameters<typeof Vue>[0] & {
    /**
     * @valaxy
     */
    isCustomElement?: ((tag: string) => boolean)[]
    /**
     * @valaxy
     * @see https://cn.vuejs.org/guide/scaling-up/tooling#note-on-in-browser-template-compilation
     * Browser template compilation:
     * - 'lazy': load the compiler when rendering HTML excerpts or decrypted content.
     * - true: include the compiler eagerly, also supporting arbitrary Vue `template` options.
     * - false: disable browser compilation (HTML excerpts and decrypted templates require it).
     *
     * @default 'lazy'
     * @description 浏览器模板编译模式，默认按需加载
     */
    browserTemplateCompilation?: boolean | 'lazy'
  }
  /**
   * Built-in Vue 3 component auto-import options (compatible with `unplugin-vue-components` resolvers & options).
   *
   * exclude @default components/.exclude
   */
  components?: ComponentsOptions
  /**
   * Layout system options, compatible with vite-plugin-vue-layouts-next.
   * @see https://valaxy.site/guide/custom/extend#automatic-layout-registration
   */
  layouts?: Partial<LayoutsOptions>
  /**
   * @see https://router.vuejs.org/file-based-routing/
   */
  router?: Parameters<typeof Router>[0] & {
    /**
     * Extra frontmatter keys to omit from serialized `route.meta.frontmatter`.
     * Full frontmatter remains available inside each page's lazy Markdown chunk.
     */
    excludeFrontmatterKeys?: string[]
    /**
     * Frontmatter keys to keep in serialized `route.meta.frontmatter` even if
     * they are in the default page-only exclusion list. Sensitive keys
     * (`password`, `gallery_password`, encrypted payloads) are always excluded.
     */
    includeFrontmatterKeys?: string[]
  }
  /**
   * @see https://unocss.dev/config/
   */
  unocss?: UnoCSSConfig
  /**
   * rollup-plugin-visualizer
   * @see https://github.com/btd/rollup-plugin-visualizer
   */
  visualizer?: PluginVisualizerOptions
  /**
   * @see https://github.com/yuyinws/vitepress-plugin-group-icons
   */
  groupIcons?: GroupIconOptions
  /**
   * unocss presets
   * @see https://unocss.dev/guide/presets
   */
  unocssPresets?: {
    attributify?: Parameters<typeof presetAttributify>[0]
    icons?: Parameters<typeof presetIcons>[0]
    typography?: Parameters<typeof presetTypography>[0]
    wind4?: Parameters<typeof presetWind4>[0]
  }
  fuse?: {
    /**
     * @en_US Extends the metadata fields returned by the search
     * @zh_CN 扩展搜索返回的元数据字段
     * @default []
     * @description:en-US By default, returns the following fields: title, tags, categories, author, excerpt, link
     * @description:zh-CN 默认返回以下字段：title、tags、categories、author、excerpt、link
     */
    extendKeys?: string[]
  }
  /**
   * @experimental
   * Enable Vite DevTools, Valaxy DevTools and Vue DevTools
   * @see https://devtools.vite.dev/
   */
  devtools?: boolean
  /**
   * Enable the local, read-only MCP endpoint during development.
   * @zh 开启开发环境的本地只读 MCP 服务，默认关闭。
   * @default false
   */
  mcp?: boolean | {
    /** Include drafts in MCP results. Password-protected pages remain excluded. */
    includeDrafts?: boolean
  }
  /**
   * @en config for markdown (include markdown-it plugins)
   * @zh markdown 相关配置
   * {@link MarkdownOptions}
   */
  markdown?: MarkdownOptions & Parameters<typeof Markdown>[0]
  /**
   * @en Extend markdown, you can modify the markdown content/excerpt
   * @zh 扩展 markdown
   */
  extendMd?: (ctx: {
    route: EditableTreeNode
    data: Readonly<Record<string, any>>
    content: string
    excerpt?: string
    path: string
  }) => void
  /**
   * @en Addons system
   * @zh 插件系统
   * @see 为什么需要插件？ [Why Addon? | Valaxy](https://valaxy.site/addons/why)
   * @see 插件橱窗 [Addons Gallery | Valaxy](https://valaxy.site/addons/gallery)
   * @example
   * ```ts
   * import { defineValaxyConfig } from 'valaxy'
   * import { addonTest } from 'valaxy-addon-test'
   *
   * export default defineValaxyConfig({
   *   addons: [
   *     // we always recommend to use function, so that you can pass options
   *     addonTest(),
   *   ]
   * })
   * ```
   */
  addons?: ValaxyAddons

  /**
   * @en Hooks system, you can customize each stage of the lifecycle.
   * @zh 钩子系统，你可以对生命周期的各个阶段进行定制。
   * @see https://valaxy.site/guide/custom/hooks
   */
  hooks?: Partial<ValaxyHooks>

  /**
   * @experimental
   * CDN externals configuration.
   * Specify modules to load from CDN instead of bundling them.
   * Only takes effect during `valaxy build`, not in dev mode.
   * @see https://github.com/YunYouJun/valaxy/issues/604
   */
  cdn?: {
    /**
     * Modules to load from CDN instead of bundling
     * @default []
     */
    modules?: CdnModule[]
  }

  /**
   * @experimental
   * Content loaders for fetching content from external CMS platforms.
   * Loaded content is written as .md files to `.valaxy/content/pages/`
   * and automatically integrated into the routing and markdown pipeline.
   * @see https://github.com/YunYouJun/valaxy/issues/294
   */
  loaders?: ContentLoader[]
}

export type ValaxyApp = ReturnType<typeof createValaxyNode>
