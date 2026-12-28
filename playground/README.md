# Valaxy Playground

[中文站点配置](../docs/pages/zh/guide/preview.md) · [English site guide](../docs/pages/guide/preview.md) · [Web 示例](./examples/web/main.ts) · [iOS 示例](./examples/ios/README.md) · [验收记录](./VERIFICATION.md)

这个宿主用同一套公开协议连接内置的 Yun、Press 和站点作者主动开启的预览。它不需要服务端渲染。常规的站点构建不会构建这个多站点宿主。

## 本地运行

在仓库根目录使用 Node.js 22.12+ 和 pnpm。

```bash
pnpm install
pnpm run build
pnpm build:playground
pnpm playground
```

- 打开 [Playground](http://127.0.0.1:4860/)。修改标题、正文或发布路径，切换 Yun 和 Press。桌面上可切换手机宽度，窄屏上用「编辑」和「预览」切换。
- [最小 Web 示例](http://127.0.0.1:4860/examples/web/) 只有原生文本框、状态和一个 iframe。修改 [main.ts](./examples/web/main.ts) 顶部的 `site` 可以接入其他站点。
- 纯预览入口分别为 [Yun](http://127.0.0.1:4860/themes/yun/embed/) 和 [Press](http://127.0.0.1:4860/themes/press/embed/)。它们在握手前保持空白。对应清单位于 `themes/<theme>/manifest.json`。
- 上述命令只生成和读取本地 `playground/dist/`。静态托管时保留目录层级和末尾斜杠，确保每个目录的 `index.html` 可访问。不要用编辑器首页兜底所有路径。无需发布站点即可测试。

## Cloudflare Pages 托管

为 `play.valaxy.site` 使用独立的 Pages 项目。在仓库根目录安装锁定的依赖，运行 `pnpm run build && pnpm build:playground`，只发布 `playground/dist`。保留根目录的 `404.html`，避免缺失的清单、脚本或嵌入页返回编辑器首页。不要开启 Web Analytics 或注入第三方脚本。

[`_headers`](./public/_headers) 让入口和清单每次重新验证缓存，带哈希的资源长期缓存。官方页面只允许同源祖先嵌入。连接外部站点时，由该站点允许 `https://play.valaxy.site` 读取清单并嵌入预览。

这些规则按域名根目录编写。自行托管到 `/studio/` 等子目录时，请给响应头规则和 [404 页](./public/404.html)的返回链接加上相应前缀。若允许其他页面嵌套 Playground，请将受信的祖先来源加入 `frame-ancestors`。

## 连接自己的站点

1. 按[接入指南](../docs/pages/zh/guide/preview.md)的「允许外部编辑器」一节配置站点。用本地宿主时，允许的来源是 `http://127.0.0.1:4860`。站点的 `allowedOrigins`、清单的 CORS 和 embed 的 `frame-ancestors` 各自控制不同的环节。
2. 点击「连接站点」，填写含部署前缀的站点地址，例如 `https://blog.example/notes/`。默认查找 `/notes/__valaxy/preview/manifest.json`。自定义目录请填完整清单地址。站点须使用 HTTPS，本地测试可用 `http://localhost` 或 `http://127.0.0.1` 加端口号。
3. 核对显示的接收方后再允许发送。确认前只加载清单和空的预览框。第三方主题脚本能够读取你同意发送的全文、路径和后续修改。切站或重载会撤销上次授权。取消时可继续使用内置示例。
4. 一次只创建一个 iframe。切站时保留正文、重置发布路径并销毁旧连接。超时、入口缺失、协议不兼容或构建版本变化时，界面隐藏旧预览并显示恢复方法。站点没有开启预览时不能从普通文章推断真实主题效果。

## 版本 1 协议

`valaxy/preview/host` 提供 `discoverPreview`、`connectPreview` 和类型声明。`valaxy/preview/protocol` 提供消息类型、校验器和大小上限。宿主应等待 `onReady` 并确认接收方后再调用 `render`，卸载时调用 `dispose`。可直接向 `connectPreview` 提供已批准的 `embed: URL`。同时提供清单时还会核对 `buildId` 和 `base`。

| 方向 | 消息 | 约束 |
| --- | --- | --- |
| 宿主 → 预览 | `hello` | 每次加载生成新 `sessionId`，重试复用同一 ID |
| 预览 → 宿主 | `ready` | 返回 `manifest`，包含 Valaxy 和主题版本、能力、路径、协议、`buildId` |
| 宿主 → 预览 | `render` | 递增 `revision`，发送完整的 `source` 和可选的 `path`、`locale`、`appearance`、`media` |
| 预览 → 宿主 | `rendered` 或 `error` | 回传 `revision` 与 `diagnostics`，握手错误使用修订号 0 |

所有消息都带 `protocol: 1` 和 `sessionId`。宿主通过 [postMessage](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage) 指向明确来源。两端校验窗口、来源、会话和结构，忽略过期回复。清单上限 32 KiB。草稿上限 1 MiB，按 UTF-8 字节计。`path` 为含部署前缀的绝对路径，可使用中文，不含查询或片段。`appearance` 取 `auto`、`light` 或 `dark`。

尚未发布的图片可由编辑器显式传入。`media` 的键是完整的站内图片路径，值为 PNG、JPEG、GIF 或 WebP 的 Base64 data URL。每次最多 32 项，编码后的值合计不超过 4 MiB。下一次未传入时即失效。不要传账号令牌、Cookie、文件句柄或可调用的原生桥。清单请求省略凭据。跨源 iframe 使用沙箱并请求 `credentialless`，浏览器支持存在差异，建议把自定义渲染器放在无账号数据的独立来源。

```ts
// 在 ready 且作者已同意接收方之后调用
connection.render({
  source: '## 雨后\n\n![山路](./trail.png)',
  path: '/blog/posts/walk',
  locale: 'zh-CN',
  appearance: 'auto',
  media: { '/blog/posts/trail.png': pngDataURL },
})
```

主题作者可参考 [Yun 适配](../packages/valaxy-theme-yun/preview/index.ts) 和 [Press 适配](../packages/valaxy-theme-press/preview/index.ts)。`preview/index.ts` 从 `valaxy/preview/theme` 引入 `definePreview`，用它包装预编译的主题文章组件。组件接收 `page` 和公开的 `theme` 展示属性，默认插槽由核心提供。可用 `preview/styles.ts` 指定仅供预览使用的样式入口，默认使用 `styles/index.ts`。预览不挂载站点应用、评论、广告或分析插件。

## 回归检查

```bash
pnpm exec playwright install chromium
pnpm test:yun-preview
pnpm test:playground
pnpm test:preview-package
```

`test:playground` 读取静态文件，用浏览器路由提供 `https://host.test/studio/`、`https://yun.test/blog/` 和 `https://press.test/notes/` 及相应的 HTTP 头。检查 Press 同稿 SSG 对照、来源隔离、确认与取消授权、嵌套 iframe、快速输入、重载、版本变化、失败恢复和移动布局。测试不会发布这些站点。默认使用 Chromium。CI 通过以下命令复用同一套静态产物测试两种浏览器。

```bash
pnpm exec playwright install webkit
pnpm test:playground --with-webkit
```

`test:preview-package` 在工作区外用 pnpm 安装打出的 tarball，再通过 CLI 和公开入口构建测试站与两个主题。各项检查不依赖在线 Playground 或任何下游产品。
