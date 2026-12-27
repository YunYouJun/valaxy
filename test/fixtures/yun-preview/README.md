# Yun static preview fixture

**English** | [简体中文](./README.zh-CN.md)

This experiment is **off by default**. Ordinary builds omit the preview page
and its browser parser. The command below adds it only to this test site.
See the [bundle size comparison](./README.zh-CN.md#体积对比) for measurements.

After `pnpm run build`, run `pnpm test:yun-preview` with Playwright Chromium installed.
The command builds this site with ordinary SSG, checks its client modules and
output, then explicitly builds the separate preview and compares both in Chromium.
The browser test serves only files from `dist/` under `https://static.test/blog/`.
It intercepts requests locally, so the test needs no running web service.
The ordinary site uses local image requests to stand in for ads, comments
and analytics. The test verifies that none of them run in the preview.

The fixture imports the built `valaxy/preview` browser renderer through
`valaxy-theme-yun/preview`. Its Vite setup uses `valaxy/preview/node` for
component resolution and UnoCSS. Use matching core and Yun packages built
with these entry points. No preview module is imported by a normal article.

To try it manually, mount `dist/` at `/blog/` on a static file server. Open
`/blog/preview/` and run this in that page's console, or call the same method
on a same-origin iframe's `contentWindow` after it loads.

```js
window.yunPreview.render(`---
title: First draft
type: bilibili
prose: editorial
---

[[toc]]

## New section

::: tip
A note[^1].
:::

![Picture](./picture.svg)

[^1]: Only in this tab.`, '/blog/posts/unpublished')
```

Each call replaces the full document. Pass the published URL path including the
deployment base. Links resolve from that path and only fragment links scroll.
Images must be in the test site's public image list. Unknown or remote images
are reported without fetching. Diagnostics appear below the article and on
`window.yunPreview.diagnostics`.

This English fixture supports string titles (falling back to the first H1),
date text, tags, categories, Yun type and prose presets, simple title colors
and the aside toggle. It renders basic Markdown, standard Yun callouts, inline
TOC, heading anchors and linked footnotes. It omits tooltip interactions,
arbitrary HTML, Vue components, build plugins, syntax highlighting and math.
The preview follows the system color scheme and forgets drafts on reload.
There is no generic site option, cross-origin messaging or editor in this step.
