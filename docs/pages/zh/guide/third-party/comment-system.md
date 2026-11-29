---
title: 第三方评论系统
categories:
  - third
---

存在许多第三方评论系统，下面简要介绍下各评论系统集成方式。

> [第三方评论系统之我见](https://www.yunyoujun.cn/posts/third-party-comment-system)

## Waline {#waline}

> [Waline](https://waline.js.org/) 是一个依赖服务端实现的评论系统，它可以托管在 Vercel 等平台上。

使用 [valaxy-addon-waline](https://github.com/YunYouJun/valaxy/blob/main/packages/valaxy-addon-waline/README.md) 集成。

> valaxy-addon-waline 是基于 Waline 的一个 Valaxy 插件。
> 除此之外，我们推荐您可以使用 [kotodama](https://github.com/YunYouJun/kotodama) 进行评论管理，它是一个基于 Waline 服务端实现的评论管理系统。

### 安装 {#安装}

```bash
npm i valaxy-addon-waline
# pnpm add valaxy-addon-waline
```

```ts [valaxy.config.ts]
import { defineValaxyConfig } from 'valaxy'
import { addonWaline } from 'valaxy-addon-waline'

export default defineValaxyConfig({
  // or write it in site.config.ts
  siteConfig: {
    // 启用评论
    comment: {
      enable: true
    },
  },
  // 设置 valaxy-addon-waline 配置项
  addons: [
    addonWaline({
      // Waline 配置项，参考 https://waline.js.org/reference/client/props.html
      serverURL: 'https://your-waline-url',
    }),
  ],
})
```

### 评论区懒加载（Theme Yun） {#lazy-comments}

在 `valaxy-theme-yun` 中，你可以将评论区组件的挂载延后到接近视口（通过 `IntersectionObserver`）或用户手动点击加载按钮时再触发。

- **全局配置**：在 `site.config.ts` 中设置 `comment.lazy: true`（默认 `false`）。
- **单页覆盖**：在文章 frontmatter 中设置 `lazyComment: true` 或 `lazyComment: false` 覆盖全局配置。

```ts [site.config.ts]
export default defineSiteConfig({
  comment: {
    enable: true,
    lazy: true,
  },
})
```

```md [pages/posts/hello.md]
---
title: 你好
lazyComment: false
---
```

启用评论区懒加载后：

- 激活前会展示轻量占位卡片和“加载评论”按钮，滚动接近或点击按钮后才加载评论系统。
- 打印页面（`@media print`）时，未加载的评论占位会自动隐藏。
- 使用 `valaxy-addon-waline` 时，文章元信息中的阅读量与评论数（`YunWalineMeta`）仍会在页面加载时同步，并在评论区挂载时将访问归属无感交接给 `WalineClient`，避免单次访问重复计数。

## Utterances {#utterances}

> [Utterances](https://utteranc.es/) 是一个基于 GitHub Issues 实现的评论系统。

它可以直接通过挂载 JS 脚本集成。

在博客根目录下新建 `App.vue`，添加挂载脚本:

<<< @/../demo/yun/App.vue

<<< @/../demo/yun/composables/use-utterances.ts

