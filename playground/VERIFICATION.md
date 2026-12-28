# 静态草稿预览验收记录

[返回试用说明](./README.md) · [需求 #789](https://github.com/YunYouJun/valaxy/issues/789) · [普通文章与预览体积对比](../test/fixtures/yun-preview/README.zh-CN.md)

本次在 macOS 上使用 Node.js 26.15.0 和 pnpm 12.30.1 验证，普通文章对照基线为 `5d0a84fe`。以下结果只覆盖本地构建。未发布官方站点，未接入下游产品。真机性能项仍待验证。

## 站点与宿主

| 验收项 | 本轮结果 |
| --- | --- |
| 默认关闭 | SPA、SSG 均通过。关闭后重建移除旧入口。普通文章加载 41 个 JS 和 1 个 CSS，开关两种状态均为 0 个预览请求。对全部普通客户端块检查解析器和编辑器依赖。 |
| 纯静态预览 | 根目录、`/blog/` 和自定义输出目录通过。支持未参与构建的文章。目录冲突、主题与插件路由冲突均有检查。 |
| 主题与内容 | Yun 同稿对照 SSG 的标题、元数据、容器、脚注、目录、锚点、主色和排版，移除字段后恢复默认值。Press 同稿对照标题、标题样式、目录、锚点和脚注。另检查深浅色、移动宽度、自闭合注册组件和按需公式扩展。 |
| 图片与链接 | 支持按文章路径解析相对引用、按部署前缀解析根路径引用、按修订传入内存图片。测试中文、`@2x`、`+` 和等价编码的文件名，不转发草稿里的查询参数。清单缺图、文件实际返回 404 和无效内存图片均给出诊断。 |
| 内容与会话隔离 | 检查原始 HTML、表达式、未注册组件、受限属性、扩展降级和超限恢复。预览不加载测试站的评论、广告和统计，不把草稿放进地址、持久存储或索引。 |
| 跨源与多站点 | Chromium、WebKit 通过。另用三个回环端口分别托管宿主、Yun `/blog/` 和 Press `/notes/`，验证 CORS 允许宿主并拒绝未授权站点。 |
| 切换与失败恢复 | 验证确认前和取消授权后外站未收到正文，取消后恢复内置主题。覆盖重载后重新确认、单实例切换、嵌套 iframe、连续 100 次修改、旧回复、协议和构建版本不匹配。 |
| 独立安装 | 用 `pnpm pack` 产物在仓库外安装，检查入口和类型声明，编译两套主题入口、Web 示例与宿主，再构建实际站点。 |

## 回归命令

先安装仓库依赖以及 Playwright 的 Chromium 和 WebKit。以下命令从仓库根目录运行。

```bash
pnpm run build
pnpm lint
pnpm stylelint:check
pnpm typecheck
actionlint .github/workflows/playwright.yml
pnpm test --run --maxWorkers=1 --testTimeout=60000 --hookTimeout=60000
pnpm test:yun-preview
pnpm test:playground --with-webkit
pnpm test:preview-package
node --experimental-strip-types test/fixtures/yun-preview/size.ts test/fixtures/yun-preview/dist playground/dist

pnpm build:demo
pnpm test:demo
PLAYWRIGHT_SUITE=yun pnpm exec playwright test --workers=1 --reporter=list \
  e2e/theme-yun/footer.spec.ts e2e/theme-yun/template-compiler.spec.ts \
  e2e/theme-yun/markdown/container.spec.ts e2e/theme-yun/markdown/header-anchor.spec.ts \
  e2e/theme-yun/toc.spec.ts

pnpm docs:build
pnpm verify:api
pnpm exec playwright test --config=playwright.ssg.config.ts --workers=1 --reporter=list \
  e2e/docs/press-aside.spec.ts e2e/docs/sidebar.spec.ts e2e/docs/footnote-preview.ssg.spec.ts
```

首版 `b4a06ffb` 的构建、静态检查和独立安装均通过。Vitest 通过 162 个文件、1,290 项测试，包含 Markdown、路由和 SSG。示例产物检查通过 8 项，普通 Yun 通过 15 项浏览器测试。文档验证覆盖 745 个 API 页面和 9,589 条内部链接。Press 文档通过 21 项浏览器测试，桌面触摸和移动鼠标悬停两项按设备跳过，分别在对应设备上通过。

复核修订后重跑了预览、Markdown、路由和 SSG 专项，13 个文件共 80 项通过。Yun 静态站和 Chromium、WebKit 双浏览器宿主验证均通过。独立安装的体积数据与复测方式见[体积对比](../test/fixtures/yun-preview/README.zh-CN.md#体积对比)。每次推送的完整结果见 [PR #881 检查记录](https://github.com/YunYouJun/valaxy/pull/881/checks)。

## 移动端

下表是首版 `b4a06ffb` 的样本。iOS 27 的 iPhone 15 Pro 模拟器上，Safari 加载 Web 示例后完成 40 次连续修改、超限拒绝和恢复。WKWebView 的两项 XCUITest 覆盖输入、重载、切换主题、长文测量和恢复原稿。后续修订增加了在测量中切换主题的检查。复测命令与采样方法见 [iOS 示例](./examples/ios/README.md)。

| 内置主题 | 本轮构建 ID | 本地资源首次读取 | 40 次合成更新 P95 |
| --- | --- | ---: | ---: |
| Yun | `5844e5a3-c4c6-4f4d-bd2e-96ad64efe67f` | 427,302 B | 59 ms |
| Press | `c49de169-452b-4a96-b3f5-c1c42f808f07` | 368,281 B | 50 ms |

每次在约 3.5 kB 文本上修改标题，包含 25 ms 输入合并和两个动画帧。两套主题都完成了 105,600 B 长文的三次修订和原稿恢复。首次读取统计内置资源的未压缩字节，排除原生读取的清单。每次重新构建都会生成新 ID。

**仍需真实 iPhone**。在已授权设备上记录网络冷加载传输量、真实连续输入到绘制的 P95，以及长文编辑和反复切站时应用与 WebContent 的峰值内存。模拟器数据仅用于复现功能，性能门槛待真机采样后确定。
