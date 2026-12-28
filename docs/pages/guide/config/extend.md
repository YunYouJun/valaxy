---
title: Extend Config
categories:
  - config
---

::: tip

Extend Config is an advanced configuration provided by Valaxy, allowing you to customize more low-level and build-related settings.

:::

Below are all the extend configuration options and related types.

> [packages/valaxy/node/types/index.ts](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy/node/types/index.ts)

::: details package/valaxy/node/types/index.ts ValaxyExtendConfig

<<< @/../packages/valaxy/node/types/index.ts#snippet{ts:line-numbers}

<<< @/../packages/valaxy/node/types/config.ts#snippet{ts:line-numbers}

:::

So you can use it like this:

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
          // SSG pages need their own HTML; disable the SPA fallback.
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

See [Using vite-plugin-pwa](/guide/third-party/vite-vue#using-vite-plugin-pwa) for SSG configuration and updating or removing an existing service worker.

### Build

The `build` field configures the behavior of `valaxy build`.

#### ssgForPagination

When enabled, Valaxy generates static HTML for pagination pages (e.g., `/page/1`, `/page/2`). Default is `false`.

#### foucGuard

FOUC (Flash of Unstyled Content) guard. Inlines `body { opacity: 0 !important }` in `<head>` and uses JS to monitor all stylesheets until they finish loading, then removes the hidden style tag to reveal the page with a smooth fade-in.

- `enabled` (default `true`): enable/disable the guard
- `maxDuration` (default `5000`): max wait time (ms) before force-showing the page. Set to `0` to disable the timeout fallback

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

### @vitejs/plugin-vue

Valaxy integrates [`@vitejs/plugin-vue`](https://github.com/vitejs/vite-plugin-vue/tree/main/packages/plugin-vue) by default. You can configure it via the `vue` option.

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

### Vite

You can refer to the [Vite documentation](https://vite.dev/config/shared-options.html) to customize Vite-related configurations.

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  vite: {
    plugins: []
  }
})
```

### SSG Options

Customize the built-in Valaxy SSG engine via `vite.ssgOptions`. Valaxy auto-generates the sitemap after the build; your callbacks run after it.

Supported options:

- `concurrency` — number of pages rendered in parallel (default `20`)
- `includedRoutes(paths, routes)` — return the list of routes to render
- `includeAllRoutes` — also render dynamic routes
- `onBeforePageRender(route, html)` — transform the HTML template before a page renders
- `onPageRendered(route, html)` — transform a page's HTML after it renders
- `onFinished()` — runs after all pages are written (Valaxy's sitemap generation runs first)

**Heap limits do not cap total build memory.** SSG respects Node's default heap and explicit limits; it does not restart with a larger heap. For a 4 GiB environment, start with a 1.5 GiB heap and measure the full build:

```bash
NODE_OPTIONS=--max-old-space-size=1536 pnpm build --ssg
```

See [Dev FAQ - JavaScript heap out of memory](/dev/faq#javascript-heap-out-of-memory) for details.

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  vite: {
    ssgOptions: {
      // Number of pages rendered in parallel
      // concurrency: 20,

      // Customize which routes to generate
      // includedRoutes(paths, routes) {
      //   return paths.filter(p => !p.includes(':'))
      // },

      // Callback after the build finishes (Valaxy's sitemap runs first)
      async onFinished() {
        console.log('SSG build finished!')
      },
    },
  },
})
```

### Markdown

You can customize Markdown-related configurations, such as code themes, block content, adding `markdown-it` plugins, transformers, etc.

See the effect at: [Markdown](/guide/markdown).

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

### DevTools

During development, Valaxy enables [Vite DevTools](https://devtools.vite.dev/) and adds a **Valaxy** panel to its floating dock. Open that panel to manage posts, collections, and source configuration. The first connection asks for the one-time code printed in your terminal.

[Vue DevTools](https://devtools.vuejs.org/) remains available for inspecting Vue components and state. Vite DevTools hosts the framework tools; Vue DevTools handles Vue runtime debugging. Valaxy no longer adds its panel as a custom Vue DevTools tab.

You can also open `<base>__valaxy_devtools__/` directly, for example `/__valaxy_devtools__/` or `/blog/__valaxy_devtools__/`. File operations work in the standalone page; current-page highlighting requires an embedded panel or a same-origin opener.

Set `devtools: false` in `valaxy.config.ts` to disable the development tools and page bridge. Production builds do not include them.

**MCP is disabled by default**. Set `mcp: true` in `valaxy.config.ts` to independently enable local read-only tools for listing posts, searching and reading Markdown, and browsing collection directories. This setting is independent of `devtools`: disabling the panel does not stop an enabled MCP server; use `mcp: false` to disable MCP. The built-in panel still disables WebMCP. See [MCP: disabled by default, opt-in integration](/guide/work-with-ai#mcp) for configuration and client connection examples.

#### Addon DevTools panels <PressExperimentalBadge /> {#addon-devtools-panels}

The native **Valaxy** Dock group contains the main panel and addon tools. Enabled addons can register independent panels, editor fields and draft checks through a lazy Node-side entry:

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  addons: [{
    name: 'valaxy-addon-example',
    devtools: () => import('valaxy-addon-example/devtools'),
  }],
})
```

With API v1, define contributions with `@valaxyjs/devtools/plugin` and share posts, configuration and change notifications through `@valaxyjs/devtools/client-api`. Editor fields are written only on explicit save; checks receive the unsaved draft. Disabled addons, disabled DevTools and production builds do not load the entry.

See the repository's [DevTools README](https://github.com/YunYouJun/valaxy/tree/main/packages/devtools#addon-extensions-experimental-api-v1) for the full API and runnable SEO example. Restart the dev server after changing plugin registration.

### Addons

See [Using Addons](/addons/use).

### UnoCSS

See [UnoCSS](/guide/config/unocss-options).

### Modules

#### RSS

Valaxy has a built-in RSS module, which can be configured in `valaxy.config.ts` through the `modules.rss` configuration item.

- `enable`: Whether to enable the RSS module. Default is `true`, enabled.
- `fullText`: Whether to output the full text of the article. Default is `false`, only the summary is output.
- `extractImagePathsFromHTML`: Whether to use the emitted image URLs in feeds. Default: `true`.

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

**About `extractImagePathsFromHTML`**

When you reference images with relative paths in Markdown (e.g., `![pic](test.webp)`), Vite will bundle the image and generate a hashed filename (e.g., `/assets/test.zBFFFKJX.webp`).

- When enabled (default): RSS looks up each emitted asset by its source path. Images with the same filename in different directories point to their respective build outputs.
- When disabled: Image URLs in RSS feed will be constructed based on the post directory, like `https://example.com/posts/article-name/test.webp`

Running `valaxy rss` separately reuses the asset mapping from the last build in `.valaxy`. Older builds can still use unambiguous image names from rendered HTML. Rebuild to enable matching by source path.

#### LLMS

Valaxy has a built-in LLMS module, following the [llms.txt standard](https://llmstxt.org/), to generate AI-readable Markdown content during build.

When enabled, the build output will include:

- `/llms.txt` — Page index grouped by directory, with links to individual `.md` files
- `/llms-full.txt` — All page content concatenated (optional)
- `/*.md` — Raw Markdown files for each page, accessible via URL

When you set `timezone` in `site.config.ts`, Valaxy uses it to interpret timestamps without an offset when sorting posts and to display dates in `llms-full.txt`. A date without a time, such as `2024-03-01`, keeps its calendar day.

Themes can use the `useCopyMarkdown()` composable to add a "Copy Markdown" button on post pages (built-in support in Yun theme).

- `enable`: Whether to enable the LLMS module. Default is `false`, disabled.
- `files`: Whether to generate individual `.md` files for each page. Default is `true`.
- `fullText`: Whether to generate `llms-full.txt` (with all page content inlined). Default is `true`.
- `prompt`: Custom prompt text, added to the `llms.txt` description section. Default is `''`. Multiple lines are each prefixed with `>`.
- `include`: Glob patterns for markdown files to include (relative to `pages/` directory). Default is `['posts/**/*.md']` to only include posts. Set to `['**/*.md']` to include all markdown files under `pages/`. You can also specify multiple directories, e.g. `['posts/**/*.md', 'guide/**/*.md']`.
- `exclude`: Glob patterns, relative to `pages/` and using the same syntax as `include`, omitted from `llms.txt` and `llms-full.txt`. `.md` files are still written when `files` is true.
- `sectionOrder`: Section headings to emit first. Other headings keep their original order. Matching ignores case.
- `locales`: Language prefixes in the URL. `locales: ['zh']` groups `/zh/guide/why` as `Guide (zh)` instead of one `Zh` section. Unset, the first path segment is still the section name.
- `featured`: Paths pinned under one leading heading (`title` defaults to `Docs`). They are not repeated later.
- `collapse`: Replace pages matching a glob with one index link and omit them from `llms-full.txt`. A `href` of `/api/` stays that directory URL.

Pages in `llms.txt` are grouped by their top-level directory (e.g. `## Posts`, `## Guide`) unless `locales`, `sectionOrder`, `featured`, or `collapse` say otherwise. Sites that only set `enable: true` keep the original grouping. See [Work with AI](/guide/work-with-ai#llms-txt) for a longer explanation, including why `llms-full.txt` can stay large after an API tree is collapsed.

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

### CDN Externals <PressExperimentalBadge /> {#cdn-externals}

With the `cdn.modules` option, you can specify certain npm packages to be loaded from CDN at runtime instead of being bundled.
This can significantly reduce bundle size and leverage CDN for faster resource loading.

This option only takes effect during `valaxy build`, not in dev mode.

::: tip

Each module in `cdn.modules` requires the following fields:

- `name`: npm package name (e.g., `'katex'`)
- `global`: global variable name the library exposes on `window` (e.g., `'katex'`)
- `url`: full CDN URL to the UMD/IIFE script
- `css` (optional): full CDN URL to the stylesheet
- `exports` (optional): named exports to re-export from the global variable (e.g., `['ref', 'computed']`)

:::

#### Example: Load KaTeX from CDN

KaTeX is bundled into the build output by default. If you want to load it from CDN to reduce bundle size, you can configure it as follows:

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

You can also use other CDN providers by replacing the URL. For example, using unpkg:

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
