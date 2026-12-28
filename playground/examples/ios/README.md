# 在 WKWebView 里预览 Valaxy 草稿

这个 SwiftUI 示例面向 iOS 17 及以上版本。它把 [Playground](../../README.md) 构建出的 Yun、Press 静态目录放进应用包，使用专用的 WKWebView。无需运行本地 HTTP 服务器，也没有产品账号或原生文件桥。

## 运行

安装 Xcode 和 [XcodeGen](https://github.com/yonaskolb/XcodeGen)，从 Valaxy 仓库根目录执行。

```bash
pnpm install
pnpm run build
pnpm build:playground
xcodegen generate --spec playground/examples/ios/project.yml
open playground/examples/ios/ValaxyPreview.xcodeproj
```

在 Xcode 选择 iOS 17+ 模拟器或已授权的测试机并运行 `ValaxyPreview`。真机需要选择你自己的开发团队和可用的 bundle ID。关闭应用不会保存草稿。

- 点「重载」时，同一内置主题复用现有 WebView，重新载入页面并握手。切换主题时，示例清空旧页面，新建独立的 WebView。两种操作都会中止测量、清除计时，并用编辑区里的最新草稿开始第 1 次修订。
- 内置页面的 WebContent 进程退出时，示例会自动恢复一次。握手期间如果 JavaScript 先报错，示例会在原有的 12 秒握手时限内保留最新输入，收到进程退出通知后重新握手。没有退出通知时，握手超时后停止。协议或构建版本不匹配时立即停止。再次退出时，请点「重载」。远程站点不会自动重发草稿。
- 如果页面已隐藏，或在等待动画帧时变为隐藏，示例会跳过剩余的等待，保留已渲染的内容。这次输入不计入 P95。若正在测量，示例会中断本轮测量并恢复最新草稿。

## 模拟器回归

修改 `playground/examples/ios/` 的 PR 会触发 [iOS 模拟器检查](../../../.github/workflows/preview-ios.yml)。本地复测时，将 `SIMULATOR_UDID` 设为 `xcrun simctl list devices available` 中已有模拟器的标识。

```bash
xcodebuild test -project playground/examples/ios/ValaxyPreview.xcodeproj \
  -scheme ValaxyPreview -destination "platform=iOS Simulator,id=$SIMULATOR_UDID" \
  -parallel-testing-enabled NO
```

两项 UI 测试覆盖输入含代码和公式的草稿、重载、测量中从 Yun 切到 Press、切回后保留原稿，以及两套主题的长文测量。测量报告以主题命名保存在 Xcode 测试附件中。

九项会话测试覆盖以下情况。测试通过 WebKit 公开委托回调模拟进程退出，无需终止系统进程。

- 握手期间，分别验证 JavaScript 先报错和退出通知先到两种顺序。恢复后从第 1 次修订开始显示最新草稿。
- 单独的脚本错误会超时。主动停止后，迟到的退出通知不会重启会话，旧会话和 WebView 都会释放。构建版本不匹配时直接停止。
- 分别模拟页面在请求动画帧前、等待第一帧和等待第二帧时隐藏，验证中断的样本不参与统计、恢复可见后能继续编辑和计时、测量中断后能恢复最新稿。
- 测量中退出时，恢复作者最新输入，丢弃测量样本。再次退出时停止自动重试。

排查模拟器的 `WebProcess NearSuspended Assertion` 日志时，先按进程号对照相邻的 RunningBoard 记录。如果同一进程已不存在，检查提示是否出现在旧会话释放时，以及新预览能否继续编辑。若活动页面同时出现白屏、丢稿或超时，请保留系统版本和对应的测试步骤单独排查。

## 接入

- [BundledSite.swift](./Sources/BundledSite.swift) 只提供当前主题的入口和资源。`valaxy-preview://bundle/embed/index.html` 对应应用包中的 `themes/<theme>/embed/index.html`。重新构建应用前要先替换整套主题目录。未随包分发的图片请通过 `media` 传入。
- [PreviewSession.swift](./Sources/PreviewSession.swift) 只批准指定的主 frame URL，并在每次切站或重载时换用新的会话。它使用 [非持久化数据存储](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/nonpersistent%28%29)，通过 [callAsyncJavaScript 的 arguments 参数](https://developer.apple.com/documentation/webkit/wkwebview/callasyncjavascript%28_%3Aarguments%3Ain%3Ain%3Acompletionhandler%3A%29) 传递数据。正文不会拼进脚本。
- [ValaxyPreviewApp.swift](./Sources/ValaxyPreviewApp.swift) 展示如何保留最新输入、替换 WebView 并处理页面失败。网页没有通用原生调用接口。

若使用远程站点，由应用先读取清单，核对协议版本与能力，并向作者展示和确认目标来源。将清单中的相对 `entries.embed` 按清单 URL 解析为同源 HTTPS 地址。只向单独的已批准会话发送草稿。

```swift
let session = PreviewSession(endpoint: approvedEmbedURL, buildID: manifest.buildId)
session.update(.init(
    source: markdown,
    path: "/blog/posts/walk",
    locale: "zh-CN",
    appearance: "auto",
    media: ["/blog/posts/trail.png": pngDataURL]
))
// 在宿主视图中显示 session.webView。切站、撤销或退出时调用 session.stop()。
```

握手通过前只在内存中保留最后一次输入。页面地址、导航代次、会话、协议、构建版本或修订号不符时不会采纳结果。`stop()` 取消握手、绘制或测量的等待，清空会话中的草稿并用空白文档替换旧页面。第三方网页在收到正文后可以读取它。不要把账号凭据、通用脚本处理器、登录用 Cookie 或文件权限交给主题页。

## 测量

模拟器可以复现功能和检查趋势。真机数据请单独记录设备型号、系统版本、构建 ID、文稿大小、网络条件、采样次数和运行方式。

1. **冷加载** 在新的非持久化会话里运行。内置示例的「首次读取」统计从入口到首篇文章绘制之间，资源处理器实际读出的未压缩字节，排除原生读取的清单。远程模式需用 Safari Web Inspector 的 Network 面板另记冷加载传输量，包含清单、入口、脚本和样式，区分首次公式或高亮的增量。
2. **手动连续编辑** 每次输入从 SwiftUI 收到修改开始计时，经过 25 ms 合并、传参、DOM 更新，再等两个动画帧返回。界面显示最近最多 100 次已绘制更新的 P95。被下一次输入合并的中间修订不计。双帧回调只能近似表示绘制完成时间。
3. **可重复样本** 点击「测量」运行 40 次约 3.5 KB 的合成更新，包含相同的 25 ms 等待，再对约 106 KB 的长文执行三次修订，停留两秒后恢复原稿。合成结果和手动输入分别展示。
4. **峰值内存** 在真机上使用 Instruments 同时观察应用和关联 WebContent 进程。记录空闲、长文更新、交替切换 Yun/Press 十次的峰值及停止后稳定值。注明进程归属和采样方法，避免只读到原生应用占用。

测量期间使用示例文本。请勿把真实草稿、账号或调试日志写入公开报告。
