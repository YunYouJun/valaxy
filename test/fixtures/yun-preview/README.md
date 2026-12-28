# Yun static draft preview

**English** · [简体中文](./README.zh-CN.md) · [Configuration](../../../docs/pages/guide/preview.md) · [Web and iOS examples](../../../playground/README.md)

**Off by default.** Ordinary SPA and SSG builds omit the preview entry points. Articles never load the editor or preview parser. To try it on your own Yun or Press site, set `preview: { enabled: true }` in `valaxy.config.ts` and build once. This fixture exercises the acceptance criteria in [#789](https://github.com/YunYouJun/valaxy/issues/789).

## Try the fixture

Use Node.js 22.12+ and pnpm from the repository root.

```bash
pnpm install
pnpm run build
pnpm exec playwright install chromium
pnpm test:yun-preview
pnpm exec vite preview test/fixtures/yun-preview --base /blog/ --host 127.0.0.1 --port 4173 --strictPort
```

Open the [editor](http://127.0.0.1:4173/blog/__valaxy/preview/). Paste the [sample](./pages/posts/sample.md) and compare it to the [SSG article](http://127.0.0.1:4173/blog/posts/sample.html), or try a new draft.

```md
---
title: After the rain
type: bilibili
prose: editorial
tags: [Walking, Spring]
---

[[toc]]

## Trail

::: tip Route
Follow the stream.[^1]
:::

<TrailMarker tone="sky">Blue trail</TrailMarker>

![Marker](./picture.svg)

[^1]: There are two wooden bridges.
```

Replace the document with `# Summit`, a blank line and `## Return`. The first H1 becomes the title. The layout falls back to the theme default, the outline shows only “Return”, and the old tags, image and footnote disappear.

- The initial publish path is `/blog/posts/draft`. The image resolves to `/blog/posts/picture.svg`. Unlisted or remote images, unsupported components and restricted syntax produce diagnostics. Raw HTML and Vue expressions stay text.
- Save your work before leaving. The editor holds the draft in memory and clears it on reload. Fragment links scroll without changing the address. The preview does not load the comment, ad and analytics probes present on the normal test site.
- The [embed](http://127.0.0.1:4173/blog/__valaxy/preview/embed/) waits for a handshake. Use `pnpm build:playground` and `pnpm playground` for the multi-site editor. To connect a local host to this fixture, [allow its exact origin and configure response headers](../../../docs/pages/guide/preview.md#allow-a-separate-editor).

## Measured size

Chromium loaded `/blog/posts/sample` from separately installed tarballs with the same article, site settings and dependency versions. In each case the article requested 41 JS files, one CSS file and **zero preview assets**.

| Ordinary article | JS gzip | CSS gzip | Total gzip |
| --- | ---: | ---: | ---: |
| Baseline after step 1, `5d0a84fe` | 267,988 B | 60,158 B | 328,146 B |
| Current, preview off | 266,348 B | 60,149 B | 326,497 B |
| Current, preview on | 266,383 B | 60,149 B | 326,532 B |

The generator and footer now import only the package metadata they use. With preview off the article was 1,649 B smaller than the baseline. The 35 B variation between on and off can change across builds. A separate check rejects parser or editor modules in any ordinary client chunk.

| Separate preview, cold visit | JS gzip | CSS gzip | Total gzip |
| --- | ---: | ---: | ---: |
| Site editor including the initial preview | 129,939 B | 21,533 B | 151,472 B |
| Embed alone, waiting for input | 121,951 B | 19,546 B | 141,497 B |

The rows are independent visits. Including lazy highlighting, math and fonts, the opt-in static directory contained **83 files totaling 2,618,659 B uncompressed**. The `valaxy` tarball grew from 381,496 B to 404,941 B. The Yun tarball went from 160,951 B to 159,598 B.

The separately built multi-site Playground includes both themes and the Web example, totaling 170 files and 5,252,814 B uncompressed. Opening the host with Yun loaded 177,969 B gzip, with zero Press JS or CSS requests. Switching to Press for the first time added 131,881 B gzip. Ordinary site builds omit the host.

Measurements sum the default Node.js 26.15.0 `gzipSync` size per unique requested JS and CSS URL, excluding HTML, images, HTTP headers and later requests. Dependency resolution, paths, theme settings, build identifiers and compression affect results. After `pnpm test:yun-preview`, run the following script. Optionally append multiple `dist` directory paths to compare builds.

```bash
node --experimental-strip-types test/fixtures/yun-preview/size.ts
pnpm build:playground
node --experimental-strip-types test/fixtures/yun-preview/size.ts playground/dist
```

## Checks

- `pnpm test:yun-preview` runs the [build matrix](./build.ts) and [Chromium checks](./check.ts) for rendering parity, default exclusion, subdirectories, revisions, privacy and network behavior.
- `pnpm test:playground` checks [cross-origin traffic, consent, switching and recovery](../../../scripts/check-preview-host.ts).
- `pnpm test:preview-package` checks [published files, package exports and both theme adapters](../../../scripts/check-preview-package.mjs) outside the workspace.
