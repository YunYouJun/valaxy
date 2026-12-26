# Yun 静态草稿预览（实验）

[English](./README.md) | **简体中文**

这个测试站点可以在浏览器里预览一篇还没写入仓库的文章。页面复用 Yun 的文章卡片、主题主色和排版，跟随系统切换浅色和深色模式。构建一次后，修改正文和 Frontmatter 都能即时看到结果。

**默认关闭。** 普通 `valaxy build --ssg` 不生成预览页，文章页也不加载预览解析器或编辑器。目前只有仓库里的测试命令会为这个示例额外构建 `dist/preview/`，还没有面向博客站点的配置开关。设计背景见 [#789 第一步](https://github.com/YunYouJun/valaxy/issues/789)。

## 在本地试用

准备好 Node.js 22.12.0 或更高版本和 pnpm，在 **Valaxy 仓库根目录** 运行以下命令。已有依赖和 Playwright Chromium 时可以跳过对应的安装命令。

```bash
pnpm install
pnpm run build
pnpm exec playwright install chromium
pnpm test:yun-preview
```

测试先构建普通站点，检查输出目录和浏览器依赖，再单独构建预览页。Chromium 会用[同一份样稿](./pages/posts/sample.md)对比 SSG 和预览结果，并检查连续编辑、中文锚点、图片和浏览器存储。普通测试页用本地图片请求模拟评论、广告和统计，测试会确认这三类请求在预览页均未发生。测试结束后，从仓库根目录启动本地静态文件服务。

```bash
pnpm exec vite preview test/fixtures/yun-preview --base /blog/ --host 127.0.0.1 --port 4173 --strictPort
```

打开 [预览页](http://127.0.0.1:4173/blog/preview/)。页面起初为空，等待宿主传入草稿。在该页的浏览器控制台运行下面的示例。也可以打开 [SSG 样稿](http://127.0.0.1:4173/blog/posts/sample.html) 对照排版。

```js
window.yunPreview.render(`---
title: 雨后的山路
type: bilibili
prose: editorial
tags: [散步, 山野]
---

[[toc]]

## 林间

::: tip 路线
从溪边的小径上山。[^1]
:::

![路标](./picture.svg)

[^1]: 沿途有两座木桥。`, '/blog/posts/unpublished')
```

再运行一次，观察标题、排版和目录的变化。

```js
window.yunPreview.render(`# 山顶

## 返程

沿原路下山。`, '/blog/posts/unpublished')
```

每次调用都传入**完整文稿**。第二次没有 Frontmatter，文章标题会取第一个一级标题「山顶」，排版恢复主题默认值，目录更新为「返程」，原来的标签、图片和脚注随之移除。

## 传入路径与排查问题

- `render(source, path)` 的第二个参数是包含部署前缀的同源文章发布路径。例子里的 `./picture.svg` 会解析到 `/blog/posts/picture.svg`。目录、锚点和脚注在页内滚动，点击其他链接不会离开预览页。
- 图片须在构建时位于测试站点的 [public/](./public/) 中。新增图片或修改主题配置后需要重新构建。未登记的图片和远程图片不会发起请求。可在文章下方或通过 `window.yunPreview.diagnostics` 查看诊断。
- 静态托管时，把 `test/fixtures/yun-preview/dist/` 整个目录挂到 `/blog/`。预览自身的 JS 和 CSS 使用相对路径，文章图片则按发布路径加载。同源 iframe 加载完成后，宿主可调用 `iframe.contentWindow.yunPreview.render(source, path)`。当前没有跨源消息协议。

## 支持范围与隐私

- Frontmatter 支持 `title`、`date`（文本）、`categories`、`tags`（字符串或字符串列表）、`type`、`prose`、`color`（十六进制或颜色名）和 `aside`。例如，设置 `aside: false` 可隐藏侧边目录。字段格式无效时，预览会忽略该字段并提示字段名。
- 正文支持基础 Markdown、提示容器、目录、锚点和脚注。原始 HTML、Vue 组件和表达式按文本显示。当前示例未接入代码高亮、公式、脚注浮层或自定义构建插件。

预览只在当前页面内存中保留草稿，刷新后清空。它不会把草稿写入地址栏或持久存储，也不加载评论、统计或广告。浏览器开发者工具可能保留命令历史，控制台试用请使用示例文本。

## 体积对比

用同一份 Yun 测试站点和依赖，分别在改动前（`d3265c8c`）和改动后（`4d572c06`）构建普通站点。Chromium 打开 `/blog/posts/sample` 时，两次都请求了 41 个 JS 和 1 个 CSS 文件，预览资源请求均为 0。

| 普通文章页加载的资源 | 改动前 | 改动后 | 增量 |
| --- | ---: | ---: | ---: |
| JS（gzip） | 261,650 B | 261,844 B | +194 B |
| CSS（gzip） | 60,397 B | 60,408 B | +11 B |
| 合计（gzip） | 322,047 B | 322,252 B | **+205 B（约 0.064%）** |

上表对浏览器实际请求的 JS 和 CSS 文件分别用 Node.js 26.15.0 的 `gzipSync` 默认参数压缩后求和，不含 HTML、图片和 HTTP 头。共享文章布局带来了少量变化。数值仅代表这份样稿和当次依赖版本。

**单独构建预览后**，`dist/preview/` 多出 5 个文件。补充诊断和中文锚点处理后，实测未压缩共 427,173 B（约 427 kB），包括入口 HTML、JS、CSS 和两张主题背景图。按上表相同的方法压缩，预览页的 JS 为 113,392 B，CSS 为 19,231 B，合计 132,623 B。这些文件会占用静态托管空间，普通文章页不会下载它们。

## 实现位置

示例使用 `valaxy` 和 `valaxy-theme-yun` 的独立包入口。若在仓库外接入，请确认安装的两个包都包含下表中的预览入口。只有构建脚本需要 `valaxy/preview/node`。浏览器入口加载 Yun 预览组件和样式，并传入构建时生成的主题配置和图片清单。

| 职责 | 代码 |
| --- | --- |
| SSG 和预览共用的标题、目录、锚点与脚注规则 | [portable.ts](../../../packages/valaxy/node/plugins/markdown/portable.ts) |
| 浏览器解析、内容过滤和资源诊断 | [`valaxy/preview`](../../../packages/valaxy/preview/render.ts) |
| 构建时解析组件和生成 UnoCSS | [`valaxy/preview/node`](../../../packages/valaxy/preview/node.ts) |
| Yun 共用文章布局与草稿展示 | [YunArticleShell.vue](../../../packages/valaxy-theme-yun/client/YunArticleShell.vue)、[`valaxy-theme-yun/preview`](../../../packages/valaxy-theme-yun/preview/YunPreview.vue)、[draft.ts](../../../packages/valaxy-theme-yun/preview/draft.ts) |
| 测试站点的构建、浏览器入口与验证 | [build.ts](./build.ts)、[embed/main.ts](./embed/main.ts)、[check.ts](./check.ts) |
