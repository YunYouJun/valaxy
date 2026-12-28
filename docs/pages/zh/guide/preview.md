---
title: 静态草稿预览
categories:
  - guide
experimental: true
end: false
---

打开 [Valaxy Playground](https://play.valaxy.site/)，可以用同一篇草稿对比 Yun 和 Press 的排版，无需安装 Valaxy。刷新页面会清空草稿，请先保存到本地。

想在发布前看看文章的排版？试着修改下面的 `title` 或正文，观察预览如何变化。示例只在当前页面中运行，刷新后会重置。

<DraftPreviewDemo zh />

## 开启预览 {#enable-the-editor}

**站点预览默认关闭。** 请确认 Valaxy 和所用主题（Yun 或 Press）均支持静态预览。在自己的站点构建一次，就能用手机或电脑预览草稿，无需把文章写入仓库，也无需在设备上运行 Node.js。普通构建不包含编辑页、嵌入页和预览解析器，已有文章的链接也无法预览新草稿。

在站点自己的 `valaxy.config.ts` 中加入 `preview`。如果已有配置，保留现有主题和其他选项。

```ts
import { defineValaxyConfig } from 'valaxy'

export default defineValaxyConfig({
  theme: 'yun',
  preview: { enabled: true },
})
```

执行 `pnpm exec valaxy build --ssg`。使用 SPA 的站点执行 `pnpm exec valaxy build` 即可。可以先在本地查看构建结果。

```bash
pnpm exec vite preview --host 127.0.0.1 --port 4173 --strictPort
```

打开 [站内编辑页](http://127.0.0.1:4173/__valaxy/preview/)，在左侧输入 Markdown。手机上用「编辑」和「预览」切换。若站点使用 `vite.base: '/blog/'`，启动预览命令时加上 `--base /blog/`，访问路径也要以 `/blog/` 开头。

::: details 构建产物与自定义路径

| `dist/` 下的产物 | 用途 |
| --- | --- |
| `__valaxy/preview/index.html` | 编辑、切换外观、查看诊断 |
| `__valaxy/preview/embed/index.html` | 纯预览，等待宿主发送草稿 |
| `__valaxy/preview/manifest.json` | 查询入口、部署前缀、能力、版本和构建标识 |
| `__valaxy/preview/assets/` | 预览专用脚本、样式、字体和按需加载的模块 |

可用 `preview.path: 'try/write'` 更改输出目录。使用相对于输出根目录的路径，每段只用英文字母、数字、下划线或连字符。与已有文件、目录或页面冲突会中止预览构建。自定义路径时，把完整的 `manifest.json` 地址交给宿主。

:::

关闭时移除配置或设为 `enabled: false`，重新构建并同步删除旧文件。默认构建会清空输出目录。若托管服务仅追加文件，还需清除旧的预览目录和缓存。

## 写作与隐私 {#writing-and-privacy}

每次编辑都会替换整篇草稿。草稿中的展示字段优先于 `siteConfig.frontmatter` 中对应的默认值。删除这些字段后恢复站点默认值。两处都没指定时，标题取首个一级标题，样式沿用主题设置。目录和脚注随修订刷新。`draft: true` 用于控制[仓库文章的发布](/zh/guide/post#drafts)。在这里输入的文字不会成为站点页面。

::: warning 刷新前请自行保存
编辑器仅在当前页面内存里保留草稿。预览不会把它写入网址、本地存储、搜索索引或发布流程，也不加载评论、统计和广告。切换到第三方站点后，只有确认接收方才会发送草稿。确认后该站点的脚本可以读取全文、路径和后续修改，请只选择可信站点。
:::

::: details 支持哪些 Markdown 语法？
支持标准 Markdown、`[[toc]]`、锚点、脚注和 `tip`、`warning`、`danger`、`info`、`details` 容器。Shiki 和 KaTeX 在首次用到时加载。可用语言见清单中的 `capabilities.languages`。
:::

::: details Yun 和 Press 分别显示哪些字段？
Yun 展示 `title`、`date`、`categories`、`tags`、`type`、`prose` 和简单的 `color`。Press 展示标题、日期和标签。`aside: false` 隐藏大纲，`katex: false` 关闭公式。颜色仅接受合法十六进制值或颜色名。
:::

::: details 图片和链接如何解析？
文章发布路径需要包含部署前缀。例如，`/blog/posts/day-one` 中的 `./lake.png` 对应 `/blog/posts/lake.png`，从根目录引用的 `/lake.png` 对应 `/blog/lake.png`。只会加载构建时收录的 `public/` 图片或宿主传入的内存图片。未找到的图片和远程图片会显示诊断。文内锚点可以滚动，其他链接不会带你离开预览。
:::

::: details 哪些内容无法渲染？
原始 HTML、Vue 表达式和未登记组件按文本显示。预览不会执行任意模板、脚本、文件包含、远程请求指令或构建插件。Mermaid、MathJax 和需要站点应用上下文的组件不在首版支持范围内。
:::

## 允许外部编辑器 {#allow-a-separate-editor}

站内编辑器默认同源可用。要让官方 Playground 预览你的站点，请在站点配置中允许 `https://play.valaxy.site`。如果使用其他编辑器，请将下方配置和响应头中的来源替换为直接父窗口的完整来源，包含协议和非默认端口。

```ts
export default {
  preview: {
    enabled: true,
    allowedOrigins: ['https://play.valaxy.site'],
  },
}
```

还需在静态托管服务设置 HTTP 响应头。以下按站点位于 `/blog/` 举例。

```text
/blog/__valaxy/preview/manifest.json
  Access-Control-Allow-Origin: https://play.valaxy.site
  Cache-Control: no-cache

/blog/__valaxy/preview/embed/*
  Content-Security-Policy: frame-ancestors 'self' https://play.valaxy.site
  Cache-Control: no-cache
```

重新构建并部署站点后，在 Playground 中点击「连接站点」，填写包含部署前缀的地址（例如 `https://blog.example/blog/`）。核对接收方后再允许发送草稿。

清单由浏览器通过 CORS 获取，宿主不携带凭据，也不跟随重定向。允许多个来源时，服务端要逐一匹配请求的 `Origin` 并设置 `Vary: Origin`。嵌套 iframe 的每一层祖先都要符合 [frame-ancestors](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors)。此策略只能通过响应头设置。请同时检查原有的 `X-Frame-Options` 和宿主自己的 `frame-src`。

入口 HTML 和清单应重新验证缓存。带哈希的资源可以长期缓存。更改主题、配置、组件或资源后请重新构建，按同一批次更新 HTML、清单和资源。宿主会在握手时核对 `buildId`，发现版本不一致时停止发送草稿。

## 扩展和接入 {#register-components-and-integrate-a-host}

预览组件在构建时编译。只注册你信任、没有网络或存储副作用的组件，并为每个属性列出允许的字符串值。组件只接收静态属性和一层普通文本插槽。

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

例如在草稿里输入 `<TrailMarker tone="sky">山路</TrailMarker>`。UnoCSS 在构建时收集主题和登记组件使用的样式。动态类名请提前加入安全列表。草稿不能安装依赖或生成新的工具类。

宿主使用 `valaxy/preview/host` 的 `discoverPreview` 和 `connectPreview`，或直接加载该站点的 `embed/`。Web 和 iOS 共用[协议与示例](https://github.com/YunYouJun/valaxy/tree/main/playground)。仓库中的[中文测试说明](https://github.com/YunYouJun/valaxy/blob/main/test/fixtures/yun-preview/README.zh-CN.md)包含子目录试用步骤、普通文章体积对比和独立预览的加载量。
