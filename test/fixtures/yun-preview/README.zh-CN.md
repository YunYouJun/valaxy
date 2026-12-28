# Yun 静态草稿预览

[English](./README.md) · **简体中文** · [站点配置](../../../docs/pages/zh/guide/preview.md) · [Web 和 iOS 示例](../../../playground/README.md)

**默认关闭。** 普通 SPA 和 SSG 构建不生成预览入口，普通文章不加载编辑器和 Markdown 解析器。要在自己的 Yun 或 Press 站点试用，请在 `valaxy.config.ts` 中配置 `preview: { enabled: true }` 并构建一次。下文使用仓库里的测试站点，方便对照 [#789](https://github.com/YunYouJun/valaxy/issues/789) 的验收项。

## 本地试写

在仓库根目录使用 Node.js 22.12+ 和 pnpm。

```bash
pnpm install
pnpm run build
pnpm exec playwright install chromium
pnpm test:yun-preview
pnpm exec vite preview test/fixtures/yun-preview --base /blog/ --host 127.0.0.1 --port 4173 --strictPort
```

打开[站内编辑器](http://127.0.0.1:4173/blog/__valaxy/preview/)。可以把[同一份样稿](./pages/posts/sample.md)粘贴进去，对照 [SSG 文章](http://127.0.0.1:4173/blog/posts/sample.html)。也可以直接试写下面这篇未参与构建的文章。

```md
---
title: 雨后的山路
type: bilibili
prose: editorial
color: "#9a3472"
tags: [散步, 山野]
---

[[toc]]

## 林间

::: tip 路线
从溪边的小径上山。[^1]
:::

<TrailMarker tone="sky">沿蓝色路标前进</TrailMarker>

![路标](./picture.svg)

[^1]: 沿途有两座木桥。
```

把全文替换为下面三行，检查标题是否回退到「山顶」，目录是否只剩「返程」，以及旧标签、颜色、图片和脚注是否移除。

```md
# 山顶

## 返程
```

- 文章发布路径默认是 `/blog/posts/draft`。`./picture.svg` 对应 `/blog/posts/picture.svg`。未登记的图片、远程图片、未支持的组件和表达式会触发诊断。原始 HTML 和 Vue 表达式按文字处理。
- 编辑器在内存中保留当前草稿，刷新后丢弃。请在离开前自行保存。点击锚点和脚注只在文内滚动，草稿不会写入网址、存储或索引。普通测试页有评论、广告和统计请求探针，预览页不请求这些资源。
- 直接打开 [embed](http://127.0.0.1:4173/blog/__valaxy/preview/embed/) 时会看到空白页，它在等宿主握手。要体验跨站切换，在仓库根目录运行 `pnpm build:playground` 和 `pnpm playground`。本测试站点只额外放行测试用来源，若要手动跨源接入，请先按[配置说明](../../../docs/pages/zh/guide/preview.md)的「允许外部编辑器」一节允许对应的本机来源并添加 HTTP 头。

## 体积对比

以下是本轮使用相同文章、站点配置和依赖版本、在仓库外分别安装打包产物后，Chromium 访问 `/blog/posts/sample` 的结果。每次都请求了 41 个 JS 文件、1 个 CSS 文件和 **0 个预览资源**。

| 普通文章 | JS（gzip） | CSS（gzip） | 合计（gzip） |
| --- | ---: | ---: | ---: |
| 第一步合并后的基线 `5d0a84fe` | 267,988 B | 60,158 B | 328,146 B |
| 当前版本，预览关闭 | 266,348 B | 60,149 B | 326,497 B |
| 当前版本，预览开启 | 266,383 B | 60,149 B | 326,532 B |

页头和页脚只导入实际使用的包信息。关闭预览时，普通文章比基线少 1,649 B。开启和关闭之间的 35 B 差距会随构建变化。测试另查普通客户端的全部模块，避免解析器被打入共享块而漏检。

| 独立预览，首次打开 | JS（gzip） | CSS（gzip） | 合计（gzip） |
| --- | ---: | ---: | ---: |
| 站内编辑页，含初始预览 | 129,939 B | 21,533 B | 151,472 B |
| 仅 embed，等待草稿 | 121,951 B | 19,546 B | 141,497 B |

两行是独立访问，不能相加。包含按需加载的高亮、公式、字体等资源后，启用预览额外生成 **83 个文件，未压缩共 2,618,659 B**。普通文章不会下载这份目录。安装包本身有变化，`valaxy` 的 tarball 从 381,496 B 增至 404,941 B，`valaxy-theme-yun` 从 160,951 B 降至 159,598 B。

单独构建的多站点 Playground 包含两个主题和 Web 示例，共 170 个文件、5,252,814 B（未压缩）。首次打开默认 Yun 时，宿主和预览合计加载 177,969 B gzip，没有请求 Press 的脚本或样式。首次切换到 Press 新增 131,881 B gzip。普通站点构建不生成此宿主。

用 Node.js 26.15.0 的 `gzipSync` 默认参数对浏览器请求的 JS、CSS 按 URL 去重、逐文件压缩并求和。未计 HTML、图片、HTTP 头及后续按需请求。工作区依赖解析、主题配置、路径、构建标识和压缩算法都可能影响结果。完成 `pnpm test:yun-preview` 后可运行以下命令，也可在命令末尾依次传入多份 `dist` 目录进行对照。

```bash
node --experimental-strip-types test/fixtures/yun-preview/size.ts
pnpm build:playground
node --experimental-strip-types test/fixtures/yun-preview/size.ts playground/dist
```

## 实现与验证

| 位置 | 作用 |
| --- | --- |
| [portable.ts](../../../packages/valaxy/node/plugins/markdown/portable.ts) 和 [math.ts](../../../packages/valaxy/node/plugins/markdown/plugins/markdown-it/math.ts) | SSG 和浏览器共用的 Markdown 规则 |
| [valaxy/preview](../../../packages/valaxy/preview/render.ts) | 解析草稿、过滤标记和资源、生成诊断 |
| [valaxy/preview/node](../../../packages/valaxy/preview/node.ts) | 成功构建后生成独立静态目录和能力清单 |
| [Yun 文章布局](../../../packages/valaxy-theme-yun/client/YunArticleShell.vue) 和 [预览适配器](../../../packages/valaxy-theme-yun/preview/index.ts) | 共享主题展示层 |
| [构建验证](./build.ts) 和 [浏览器验证](./check.ts) | `pnpm test:yun-preview` 检查默认关闭、子目录、重建、结构和样式对照、会话与网络隔离 |
| [多站点测试](../../../scripts/check-preview-host.ts) | `pnpm test:playground` 检查授权、切站、嵌套和错误处理 |
| [独立安装测试](../../../scripts/check-preview-package.mjs) | `pnpm test:preview-package` 检查 tarball、包导出、类型声明和两款主题构建 |
