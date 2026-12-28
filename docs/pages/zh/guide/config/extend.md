---
title: 扩展配置
categories:
  - config
---

::: tip

扩展配置是 Valaxy 提供的高阶配置，允许你自定义更多与底层/构建相关的配置。

:::

以下是所有的扩展配置项与相关类型。

> [packages/valaxy/node/types/index.ts](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy/node/types/index.ts)

::: details package/valaxy/node/types/index.ts ValaxyExtendConfig

<<< @/../packages/valaxy/node/types/index.ts#snippet{ts:line-numbers}

<<< @/../packages/valaxy/node/types/config.ts#snippet{ts:line-numbers}

:::

所以，你可以像这样使用：

```ts [valaxy.config.ts]
import type { ThemeConfig } from 'valaxy-theme-yun'
import { defineValaxyConfig } from 'valaxy'
import { addonComponents } from 'valaxy-addon-components'
import { VitePWA } from 'vite-plugin-pwa'

const safelist = [
  'i-ri-home-line',
]

export default defineValaxyConfig<ThemeConfig>({
  // site config see site.config.ts or write in siteConfig
  siteConfig: {},

  theme: 'yun',
  themeConfig: {
    banner: {
      enable: true,
      title: '云游君的小站',
    },
  },

  vite: {
    // https://vite-pwa-org.netlify.app/
    plugins: [
      VitePWA({
        workbox: {
          // SSG 页面需要各自的 HTML，禁用 SPA 首页回退。
          navigateFallback: null,
        },
      }),
    ],
  },

  unocss: {
    safelist,
  },

  addons: [
    addonComponents()
  ],
})
```

PWA 的 SSG 配置及已有 Service Worker 的更新、注销方式见 [使用 vite-plugin-pwa](/zh/guide/third-party/vite-vue#使用-vite-plugin-pwa)。

### Build {#build}

`build` 字段用于配置 `valaxy build` 的构建行为。

#### ssgForPagination {#ssgforpagination}

启用后，Valaxy 会为分页页面生成独立的静态 HTML（如 `/page/1`、`/page/2` 等）。默认 `false`。

#### foucGuard {#foucguard}

FOUC（Flash of Unstyled Content）防护配置。通过在 `<head>` 中内联 `body { opacity: 0 !important }` 隐藏页面，并通过 JS 监测所有样式表加载完成后，移除该隐藏样式标签以显示页面，防止首屏样式闪烁和样式分批渲染的问题。

- `enabled`（默认 `true`）：是否启用 FOUC 防护
- `maxDuration`（默认 `5000`）：最大等待时间（毫秒），作为 CSS 加载失败时的安全兜底。设为 `0` 可禁用超时兜底

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  build: {
    ssgForPagination: false,
    foucGuard: {
      enabled: true,
      maxDuration: 5000,
    },
  },
})
```

### @vitejs/plugin-vue {#vitejsplugin-vue}

Valaxy 默认集成了 [`@vitejs/plugin-vue`](https://github.com/vitejs/vite-plugin-vue/tree/main/packages/plugin-vue) 插件，你可以通过 `vue` 配置项进行配置。

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  vue: {
    template: {
      compilerOptions: {
        isCustomElement: tag => tag.startsWith('my-')
      }
    }
  }
})
```

### Vite {#vite}

你可以参见 [Vite 文档](https://vite.dev/config/shared-options.html) 自定义 Vite 相关配置。

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  vite: {
    plugins: []
  }
})
```

### SSG Options {#ssg-options}

通过 `vite.ssgOptions` 自定义内置的 Valaxy SSG 引擎。Valaxy 会在构建后自动生成 sitemap，你的回调会在其后运行。

支持的选项：

- `concurrency` — 并发渲染的页面数（默认 `20`）
- `includedRoutes(paths, routes)` — 返回需要渲染的路由列表
- `includeAllRoutes` — 同时渲染动态路由
- `onBeforePageRender(route, html)` — 页面渲染前转换 HTML 模板
- `onPageRendered(route, html)` — 页面渲染后转换其 HTML
- `onFinished()` — 所有页面写入后运行（Valaxy 的 sitemap 生成先执行）

**堆上限不等于构建总内存上限。** SSG 遵守 Node 默认堆和显式限制，不再自动以更大的堆重启。总内存为 4 GiB 时，可先使用 1.5 GiB 堆并实测完整构建：

```bash
NODE_OPTIONS=--max-old-space-size=1536 pnpm build --ssg
```

详见 [开发 FAQ - JavaScript heap out of memory](/zh/dev/faq#javascript-heap-out-of-memory)。

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  vite: {
    ssgOptions: {
      // 并发渲染的页面数
      // concurrency: 20,

      // 自定义要生成的路由
      // includedRoutes(paths, routes) {
      //   return paths.filter(p => !p.includes(':'))
      // },

      // 构建完成后的回调（Valaxy 的 sitemap 生成始终会先执行）
      async onFinished() {
        console.log('SSG build finished!')
      },
    },
  },
})
```

### Markdown {#markdown}

可自定义 Markdown 相关配置，如代码主题、区块内容、添加 `markdown-it` 插件、transformer 等。

效果参见: [Markdown](/zh/guide/markdown)。

::: details valaxy/node/plugins/markdown/types.ts

<<< @/../packages/valaxy/node/plugins/markdown/types.ts

:::

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  markdown: {
    // default material-theme-palenight
    // theme: 'material-theme-palenight',
    theme: {
      // light: 'material-theme-lighter',
      light: 'github-light',
      // dark: 'material-theme-darker',
      dark: 'github-dark',
    },

    blocks: {
      tip: {
        icon: 'i-carbon-thumbs-up',
        text: 'ヒント',
        langs: {
          'zh-CN': '提示',
        },
      },
      warning: {
        icon: 'i-carbon-warning-alt',
        text: '注意',
      },
      danger: {
        icon: 'i-carbon-warning',
        text: '警告',
      },
      info: {
        text: 'información',
      },
    },

    codeTransformers: [
      // We use `[!!code` in demo to prevent transformation, here we revert it back.
      {
        postprocess(code) {
          return code.replace(/\[!!code/g, '[!code')
        },
      },
    ],

    config(md) {
      // md.use(xxx)
    }
  },
})
```

### DevTools {#devtools}

开发模式默认启用 [Vite DevTools](https://devtools.vite.dev/)，从悬浮 Dock 中打开 **Valaxy** 面板即可管理文章、合集和源配置。首次连接需输入开发服务器终端中显示的一次性验证码。

[Vue DevTools](https://devtools.vuejs.org/) 继续用于查看 Vue 组件和状态。Vite DevTools 提供框架工具入口，Vue DevTools 负责 Vue 运行时调试；Valaxy 面板不再作为 Vue DevTools 的自定义 Tab 嵌入。

也可以直接打开 `<base>__valaxy_devtools__/`，例如 `/__valaxy_devtools__/` 或 `/blog/__valaxy_devtools__/`。独立页面可以管理文件；当前文章高亮需要内嵌面板或同源 opener 提供页面上下文。

在 `valaxy.config.ts` 中设置 `devtools: false` 可关闭开发工具与页面通信。生产构建不包含这些工具。

**MCP 默认关闭**。在 `valaxy.config.ts` 中设置 `mcp: true` 可独立开启本地只读 MCP 服务，查询文章、搜索和阅读 Markdown、浏览合集目录。该开关与 `devtools` 独立，关闭面板不会关闭已开启的 MCP；关闭 MCP 请设置 `mcp: false`。内置面板仍关闭 WebMCP。配置示例和客户端连接方式见 [MCP：默认关闭，按需接入](/zh/guide/work-with-ai#mcp)。

#### Addon 扩展面板 <PressExperimentalBadge /> {#devtools-addons}

Vite DevTools 的 **Valaxy** Dock 分组承载主面板和 addon 面板。启用的 addon 可以通过 Node 侧 `devtools` 懒加载入口注册独立面板、文章编辑字段和草稿检查：

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  addons: [{
    name: 'valaxy-addon-example',
    devtools: () => import('valaxy-addon-example/devtools'),
  }],
})
```

在 v1 接口中，插件使用 `@valaxyjs/devtools/plugin` 定义贡献，面板通过 `@valaxyjs/devtools/client-api` 共享文章、配置与文件变化通知。声明式编辑字段在显式保存时写入，检查操作读取尚未保存的草稿。关闭 addon 或 DevTools、执行生产构建时不会加载该入口。

完整接口与可运行的 SEO 示例见仓库的 [DevTools README](https://github.com/YunYouJun/valaxy/tree/main/packages/devtools#addon-extensions-experimental-api-v1)。修改插件注册后需要重启开发服务器。

### 插件 Addons {#addons}

参见 [使用插件](/zh/addons/use)。

### UnoCSS {#unocss}

参见 [UnoCSS](/zh/guide/config/unocss-options)。

### Modules {#modules}

#### RSS {#rss}

Valaxy 内置了 RSS 模块，你可以在 `valaxy.config.ts` 中通过 `modules.rss` 配置项进行配置。

- `enable`: 是否启用 RSS 模块。默认 `true`，启用。
- `fullText`: 是否输出文章全文。默认 `false`，只输出摘要。
- `extractImagePathsFromHTML`: 是否在订阅源中使用构建产出的图片 URL。默认 `true`。

```ts [valaxy.config.ts]
export default defineValaxyConfig({
  modules: {
    rss: {
      enable: true,
      fullText: false,
      extractImagePathsFromHTML: true,
    },
  },
})
```

**关于 `extractImagePathsFromHTML`**

当你在 Markdown 中使用相对路径引用图片时（如 `![pic](test.webp)`），Vite 会将图片打包并生成带 hash 的文件名（如 `/assets/test.zBFFFKJX.webp`）。

- 启用此选项（默认）：对构建产出的图片，按源码相对路径查找实际 URL。同一篇文章里不同目录的同名图片会分别指向各自的构建产物。
- 禁用此选项：RSS feed 中的图片 URL 将基于文章目录构建，如 `https://example.com/posts/article-name/test.webp`

单独执行 `valaxy rss` 时会复用上次构建保存在 `.valaxy` 的映射。旧构建没有映射时，仍会从已构建的 HTML 查找没有歧义的图片名；重新构建可获得完整的源码路径匹配。

#### LLMS {#llms}

Valaxy 内置了 LLMS 模块，遵循 [llms.txt 标准](https://llmstxt.org/)，在构建时生成 AI 可读的 Markdown 内容。

启用后，构建产物中将包含：

- `/llms.txt` — 站点页面索引，按目录分组，包含指向各 `.md` 文件的链接
- `/llms-full.txt` — 所有页面内容的合集（可选）
- `/*.md` — 每个页面的原始 Markdown 文件，可通过 URL 直接访问

在 `site.config.ts` 中设置 `timezone` 后，Valaxy 排序时会按站点时区解析未指定时区偏移的时间，并按站点时区显示 `llms-full.txt` 中的日期。只写日期（如 `2024-03-01`）时，日期保持不变。

同时，主题可以利用 `useCopyMarkdown()` composable 为文章页添加「复制 Markdown」按钮（Yun 主题已内置支持）。

- `enable`: 是否启用 LLMS 模块。默认 `false`，关闭。
- `files`: 是否为每个页面生成独立的 `.md` 文件。默认 `true`。
- `fullText`: 是否生成 `llms-full.txt`（包含所有页面完整内容）。默认 `true`。
- `prompt`: 自定义提示词，添加到 `llms.txt` 的描述部分。默认 `''`。多行内容会逐行加上 `>`。
- `include`: 要包含的 Markdown 文件 glob 模式（相对于 `pages/` 目录）。默认 `['posts/**/*.md']` 仅包含 posts 目录。设为 `['**/*.md']` 可包含所有 `pages/` 下的 Markdown 文件，也可指定多个目录如 `['posts/**/*.md', 'guide/**/*.md']`。
- `exclude`: 相对于 `pages/` 的 glob，语法与 `include` 相同。命中的页面不进入 `llms.txt` 和 `llms-full.txt`。`files` 为 true 时仍会写出 `.md` 文件。
- `sectionOrder`: 优先输出的分组标题。其余分组保持原来的顺序。匹配时忽略大小写。
- `locales`: URL 里的语言前缀。`locales: ['zh']` 会把 `/zh/guide/why` 分到 `Guide (zh)`，而不是一个 `Zh` 分组。不设置时，分组名仍然是路径第一段。
- `featured`: 置顶到一个分组的路径（`title` 默认 `Docs`）。这些页面不会在后面重复。
- `collapse`: 把匹配 glob 的页面收成一条索引链接，并且不写入 `llms-full.txt`。`href` 为 `/api/` 时保留这个目录地址。

`llms.txt` 默认按顶级目录分组（如 `## Posts`、`## Guide`）。设置 `locales`、`sectionOrder`、`featured` 或 `collapse` 后才会改变。只开启 `enable: true` 的站点保持原来的分组。更完整的说明，以及为什么收起 API 之后 `llms-full.txt` 仍可能很大，见[与 AI 协作](/zh/guide/work-with-ai#llmstxt)。

```ts [site.config.ts]
export default defineSiteConfig({
  llms: {
    enable: true,
    files: true,
    fullText: true,
    prompt: '',
    // Default: only posts
    // include: ['posts/**/*.md'],

    // Include all markdown files under pages/
    // include: ['**/*.md'],

    // Include specific directories
    // include: ['posts/**/*.md', 'guide/**/*.md'],

    // exclude: ['secret/**/*.md'],
    // sectionOrder: ['Guide', 'Posts'],
    // locales: ['zh'],
    // featured: { title: 'Guides', paths: ['/guide/getting-started'] },
    // collapse: [{ match: 'api/**/*.md', title: 'API Reference', href: '/api/' }],
  },
})
```

### CDN 外部化 <PressExperimentalBadge /> {#cdn-externals}

通过 `cdn.modules` 配置项，你可以指定某些 npm 包在构建时从 CDN 加载，而非打包到最终产物中。
这可以显著减小构建产物体积，并利用 CDN 加速资源加载。

该配置仅在 `valaxy build` 时生效，开发模式下不受影响。

::: tip

`cdn.modules` 中的每个模块需要提供以下字段：

- `name`: npm 包名（如 `'katex'`）
- `global`: 该库在 `window` 上暴露的全局变量名（如 `'katex'`）
- `url`: CDN 脚本的完整 URL
- `css`（可选）: CDN 样式表的完整 URL
- `exports`（可选）: 需要重新导出的命名导出列表（如 `['ref', 'computed']`）

:::

#### 示例：通过 CDN 加载 KaTeX {#example-load-katex-from-cdn}

KaTeX 默认会被打包进构建产物。如果你希望通过 CDN 加载 KaTeX 以减小打包体积，可以如下配置：

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  cdn: {
    modules: [
      {
        name: 'katex',
        global: 'katex',
        url: 'https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.js',
        css: 'https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css',
      },
    ],
  },
})
```

你也可以使用其他 CDN 源，只需替换 URL 即可。例如使用 unpkg：

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  cdn: {
    modules: [
      {
        name: 'katex',
        global: 'katex',
        url: 'https://unpkg.com/katex@0.16.21/dist/katex.min.js',
        css: 'https://unpkg.com/katex@0.16.21/dist/katex.min.css',
      },
    ],
  },
})
```
