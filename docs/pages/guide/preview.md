---
title: Static draft preview
categories:
  - guide
experimental: true
end: false
---

Open [Valaxy Playground](https://play.valaxy.site/) to compare the same draft in Yun and Press without installing Valaxy. Save a local copy before refreshing the page, as a refresh clears your draft.

Try changing `title` or editing the Markdown below to see the result as you type. This example runs in the current tab and resets on refresh.

<DraftPreviewDemo />

## Enable the editor

**Site preview is off by default.** Make sure your versions of Valaxy and Yun or Press support static preview. Build your site once to preview drafts on a phone or computer without committing an article or running Node.js on the device. Ordinary builds omit the editor, embed and preview parser. An existing article URL alone cannot render a new draft.

Add `preview` to your site's `valaxy.config.ts`. Keep your existing theme and other options.

```ts
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  theme: 'yun',
  preview: { enabled: true },
})
```

Run `pnpm exec valaxy build --ssg` for SSG or `pnpm exec valaxy build` for an SPA. To inspect the static files locally, run the following command.

```bash
pnpm exec vite preview --host 127.0.0.1 --port 4173 --strictPort
```

Open the [site editor](http://127.0.0.1:4173/__valaxy/preview/) and edit the sample. On a phone, switch between **Edit** and **Preview**. If `vite.base` is `/blog/`, add `--base /blog/` to the preview command and prefix the URL path with `/blog/`.

::: details Build output and custom paths

| File under `dist/` | Purpose |
| --- | --- |
| `__valaxy/preview/index.html` | Editor, appearance controls and diagnostics |
| `__valaxy/preview/embed/index.html` | Preview only, waiting for a host |
| `__valaxy/preview/manifest.json` | Entry points, deployment base, capabilities, versions and build ID |
| `__valaxy/preview/assets/` | Separate scripts, styles, fonts and lazy modules |

Use `preview.path: 'try/write'` to choose a directory relative to the output root. Each segment may contain ASCII letters, digits, underscores and hyphens. A conflicting page, directory or file stops the preview build. Give external hosts the full `manifest.json` URL for a custom path.

:::

To turn the feature off, remove the option or set `enabled: false`, rebuild, and ensure old files are removed. Valaxy clears the output directory by default. On additive hosting, remove the old preview directory and invalidate caches too.

## Writing and privacy

Each edit replaces the entire document. Draft display fields override the corresponding defaults in `siteConfig.frontmatter`. Removing a field restores its site default. When neither defines a value, the title falls back to the first H1 and styles follow the theme. The outline and footnotes follow each revision. The [`draft: true` publishing option](/guide/post#drafts) applies to files in the repository. Text entered in this editor never becomes a page.

::: warning Save your work before reloading
The editor keeps the draft in page memory. It does not put it in URLs, persistent storage, publishing pipelines or search indexes. Preview omits comments, analytics and ads. When switching to an external site, check the recipient before sharing. Once approved, that site's scripts can read the entire draft, its path and subsequent edits.
:::

::: details Which Markdown features work?
Use standard Markdown, `[[toc]]`, heading anchors, footnotes, and `tip`, `warning`, `danger`, `info` and `details` containers. Shiki and KaTeX load on first use. Check `capabilities.languages` for supported languages.
:::

::: details Which fields do Yun and Press display?
Yun displays `title`, `date`, `categories`, `tags`, `type`, `prose` and simple `color` values. Press displays titles, dates and tags. `aside: false` hides the outline. `katex: false` disables math. Colors must be valid hex values or color names.
:::

::: details How do images and links resolve?
Include the deployment base in the publish path. In `/blog/posts/day-one`, `./lake.png` resolves to `/blog/posts/lake.png` and `/lake.png` resolves to `/blog/lake.png`. Only images inventoried in `public/` at build time or supplied in memory by the host can load. Missing and remote images produce diagnostics. Fragment links scroll within the document. Other links cannot navigate away.
:::

::: details What stays unrendered?
Raw HTML, Vue expressions and unknown components remain text. Drafts cannot execute templates, scripts, includes, network directives or build plugins. Mermaid, MathJax and components that require the full site application are outside the initial supported set.
:::

## Allow a separate editor

The same-origin editor works by default. To preview your site in the official Playground, allow `https://play.valaxy.site` in your site configuration. For a different editor, replace that origin in both the configuration and the headers below with the exact origin of the direct parent, including the scheme and any non-default port.

```ts
export default {
  preview: {
    enabled: true,
    allowedOrigins: ['https://play.valaxy.site'],
  },
}
```

Configure HTTP response headers on the static host. This example assumes a `/blog/` base.

```text
/blog/__valaxy/preview/manifest.json
  Access-Control-Allow-Origin: https://play.valaxy.site
  Cache-Control: no-cache

/blog/__valaxy/preview/embed/*
  Content-Security-Policy: frame-ancestors 'self' https://play.valaxy.site
  Cache-Control: no-cache
```

Rebuild and deploy your site, then choose **Connect site** in the Playground. Enter the site URL including its base path (for example, `https://blog.example/blog/`). Check the recipient before sharing your draft.

Manifest discovery uses CORS, omits credentials and rejects redirects. For multiple origins, match the request's `Origin` against an allowlist and return `Vary: Origin`. For nested frames, allow each ancestor in the [frame-ancestors response header](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors). Also check existing `X-Frame-Options` and the host's own `frame-src` policy.

Revalidate HTML and the manifest. Hashed assets can use long-lived caching. Rebuild after changing the theme, configuration, components or available assets. Update HTML, manifest and assets together. A `buildId` mismatch during the handshake stops draft delivery.

## Register components and integrate a host

Components are precompiled. Register only trusted components that do not make network requests or persist content. Enumerate allowed string values for each prop. Slots accept a single level of plain text.

```ts
export default {
  preview: {
    enabled: true,
    components: {
      TrailMarker: {
        file: 'components/TrailMarker.vue',
        props: { tone: ['sky', 'leaf'] },
      },
    },
  },
}
```

Try `<TrailMarker tone="sky">Trail</TrailMarker>` in your draft. UnoCSS collects styles used by the theme and registered components during the build. Safelist dynamic class names in advance. Drafts cannot install dependencies or generate utility classes.

Use `discoverPreview` and `connectPreview` from `valaxy/preview/host` or load the site's `embed/` directly. See the [Web and iOS examples](https://github.com/YunYouJun/valaxy/tree/main/playground) for the shared protocol. The [Yun fixture](https://github.com/YunYouJun/valaxy/blob/main/test/fixtures/yun-preview/README.md) covers subdirectory hosting, ordinary page size and the separate preview bundle.
