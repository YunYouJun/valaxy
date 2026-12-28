import SwiftUI
import WebKit

/// Create a fresh session when the approved site changes. No script message handlers,
/// shared cookies, account headers, file access or JavaScript interpolation.
@MainActor
final class PreviewSession: NSObject, ObservableObject, WKNavigationDelegate {
    struct Draft {
        let source: String
        var path: String? = nil
        var locale = "zh-CN"
        var appearance = "auto"
        var media: [String: String] = [:]
    }

    let webView: WKWebView
    @Published private(set) var status = "正在载入…"
    @Published private(set) var ready = false
    @Published private(set) var measuring = false
    @Published private(set) var metrics = ""
    @Published private(set) var inputTiming = ""

    private let endpoint: URL
    private let expectedBuild: String
    private let bundle: BundledSite?
    private var navigation: WKNavigation?
    private var session = UUID().uuidString
    private var revision = 0
    private var draft = Draft(source: "")
    private var base = "/"
    private var pending: Task<Void, Never>?
    private var waiting: (id: UUID, continuation: CheckedContinuation<Any, Error>)?
    private var recovered = false
    private var initialBytes = 0
    private var coldBytes: Int?
    private var inputs: [Double] = []
    private let debounce = Duration.milliseconds(25)

    /// For an online site, supply the approved HTTPS embed URL and its manifest build ID.
    init(endpoint: URL, buildID: String, bundle: BundledSite? = nil) {
        self.endpoint = endpoint
        self.expectedBuild = buildID
        self.bundle = bundle
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if let bundle {
            config.setURLSchemeHandler(bundle, forURLScheme: BundledSite.scheme)
        }
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        webView.navigationDelegate = self
        webView.allowsLinkPreview = false
        webView.alpha = 0
        guard endpoint.user == nil, endpoint.password == nil,
              endpoint.query == nil, endpoint.fragment == nil,
              endpoint.host != nil, !buildID.isEmpty,
              (endpoint.scheme == "https" && bundle == nil) ||
              (endpoint.scheme == BundledSite.scheme && endpoint.host == "bundle" && bundle != nil) else {
            status = "预览地址无效"
            return
        }
        loadDocument()
    }

    /// Reuse the live WebView only for the very same bundled site. A different
    /// theme, a remote site or a stopped session requires a new isolated view.
    func reloadBundled(_ value: Draft) -> Bool {
        guard bundle != nil, navigation != nil else { return false }
        draft = value
        recovered = false
        loadDocument()
        return true
    }

    private func loadDocument() {
        session = UUID().uuidString
        navigation = nil
        cancelPending()
        ready = false
        measuring = false
        revision = 0
        inputs.removeAll()
        inputTiming = ""
        metrics = ""
        coldBytes = nil
        initialBytes = bundle?.bytes ?? 0
        status = recovered ? "正在恢复预览…" : "正在载入…"
        webView.alpha = 0
        webView.stopLoading()
        navigation = webView.load(URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15))
        guard navigation != nil else {
            status = "无法载入预览页"
            return
        }
        // A bundled URL scheme has no HTTP timeout. Cover startup before didFinish
        // as well as the message watchdog used once the document has loaded.
        pending = Task { [weak self] in
            try? await Task.sleep(for: .seconds(20))
            guard !Task.isCancelled, let self, !self.ready else { return }
            self.stop("页面载入超时，请重新载入")
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let allowed = !ready && action.targetFrame?.isMainFrame == true && action.request.url == endpoint
        decisionHandler(allowed ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.isForMainFrame && response.response.url == endpoint ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let navigation, navigation === self.navigation, webView.url == endpoint else { return }
        cancelPending()
        let token = session
        pending = Task { [weak self] in
            guard let self, !Task.isCancelled else { return }
            do {
                let reply = try await send(["type": "hello"])
                guard token == session, reply["type"] as? String == "ready",
                      let manifest = reply["manifest"] as? [String: Any],
                      manifest["protocol"] as? Int == 1,
                      manifest["buildId"] as? String == expectedBuild,
                      let base = manifest["base"] as? String, base.hasPrefix("/"), base.hasSuffix("/") else {
                    throw URLError(.cannotParseResponse)
                }
                self.base = base
                ready = true
                update(draft)
            } catch {
                if token == session { stop("握手失败，请检查协议和构建版本") }
            }
        }
    }

    // Only one handshake, revision or measurement can be in flight. Cancelling
    // a Swift Task alone doesn't resume a pending JavaScript promise in WebKit.
    private func cancelPending() {
        pending?.cancel()
        pending = nil
        let call = waiting
        waiting = nil
        call?.continuation.resume(throwing: CancellationError())
    }

    private func send(_ fields: [String: Any]) async throws -> [String: Any] {
        try Task.checkCancellation()
        let token = session
        let current = revision
        let callID = UUID()
        let isHandshake = fields["type"] as? String == "hello"
        guard webView.url == endpoint, navigation != nil else { throw URLError(.badURL) }
        let watchdog = Task { [weak self] in
            try await Task.sleep(for: .seconds(12))
            guard let self, self.waiting?.id == callID else { return }
            self.stop(isHandshake ? "握手超时，请重新载入" : "绘制超时，请重新载入")
        }
        defer { watchdog.cancel() }
        var message = fields
        message["protocol"] = 1
        message["sessionId"] = token
        let script = """
            if (window !== window.top || location.href !== endpoint) return null
            // WKNavigationDelegate.didFinish may precede deferred module evaluation.
            if (!window.valaxyPreview) {
              await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error("Preview not ready")), 10000)
                window.addEventListener("valaxy-preview-ready", () => {
                  clearTimeout(timer)
                  resolve()
                }, { once: true })
              })
            }
            const result = await window.valaxyPreview.receive(message)
            // WebKit can suspend either frame when the page goes into the background.
            // Keep the rendered revision, but discard an interrupted timing sample.
            if (result?.type !== 'rendered') return result
            if (!measurePaint || document.hidden) return { ...result, painted: false }
            const painted = await new Promise(resolve => {
              let frame
              const finish = () => {
                document.removeEventListener('visibilitychange', onHide)
                cancelAnimationFrame(frame)
                resolve(!document.hidden)
              }
              const onHide = () => { if (document.hidden) finish() }
              document.addEventListener('visibilitychange', onHide)
              frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish) })
            })
            return { ...result, painted }
            """
        let result: Any = try await withCheckedThrowingContinuation { continuation in
            waiting = (callID, continuation)
            webView.callAsyncJavaScript(script, arguments: [
                "message": message, "endpoint": endpoint.absoluteString, "measurePaint": webView.alpha > 0,
            ], in: nil, in: .page) { [weak self] reply in
                guard let self, let call = waiting, call.id == callID else { return }
                // WebKit can fail hello before it notifies the navigation delegate
                // of a process exit. Keep the delegate and draft until that callback
                // or the original watchdog cancels this call. Only the delegate retries.
                if case .failure = reply, isHandshake, bundle != nil, !recovered {
                    status = "握手中断，等待页面恢复…"
                    return
                }
                waiting = nil
                call.continuation.resume(with: reply)
            }
        }
        try Task.checkCancellation()
        guard token == session, current == revision, webView.url == endpoint,
              let reply = result as? [String: Any],
              reply["protocol"] as? Int == 1, reply["sessionId"] as? String == token else {
            throw URLError(.cannotParseResponse)
        }
        return reply
    }

    func update(_ value: Draft, fromInput: Bool = false) {
        guard navigation != nil else { return }
        draft = value
        guard ready, !measuring else { return }
        let editedAt = CACurrentMediaTime()
        cancelPending()
        revision += 1
        let current = revision
        pending = Task {
            do {
                try await Task.sleep(for: debounce)
                let painted = try await render(value, revision: current)
                if coldBytes == nil, let bundle { coldBytes = bundle.bytes - initialBytes }
                if fromInput && painted {
                    inputs.append((CACurrentMediaTime() - editedAt) * 1000)
                    if inputs.count > 100 { inputs.removeFirst() }
                    inputTiming = "输入到绘制 P95 \(p95(inputs)) ms · \(inputs.count) 次"
                }
            } catch {
                if !Task.isCancelled && current == revision {
                    webView.alpha = 0
                    status = "渲染失败，请检查文稿和路径"
                }
            }
        }
    }

    /// Returns whether the visible page completed both animation frames.
    private func render(_ value: Draft, revision current: Int) async throws -> Bool {
        guard ready, current == revision, value.source.utf8.count <= 1_048_576,
              value.media.count <= 32,
              value.media.values.reduce(0, { $0 + $1.utf8.count }) <= 4_194_304 else {
            throw URLError(.dataLengthExceedsMaximum)
        }
        let reply = try await send([
            "type": "render", "revision": current, "source": value.source,
            "path": value.path ?? base + "posts/draft", "locale": value.locale,
            "appearance": value.appearance, "media": value.media,
        ])
        guard !Task.isCancelled, current == revision, reply["revision"] as? Int == current,
              reply["type"] as? String == "rendered", let notes = reply["diagnostics"] as? [String] else {
            throw URLError(.cannotParseResponse)
        }
        webView.alpha = 1
        status = notes.first ?? "已更新 · v\(current)"
        return reply["painted"] as? Bool == true
    }

    private func p95(_ values: [Double]) -> Int {
        Int(values.sorted()[(values.count * 95 + 99) / 100 - 1].rounded())
    }

    // The handshake can finish before the first draft has made the view visible.
    var canMeasure: Bool { ready && !measuring && webView.alpha > 0 }

    /// Synthetic benchmark. Keep the author's text in memory and restore it afterwards.
    func measure() {
        guard canMeasure else { return }
        measuring = true
        cancelPending()
        pending = Task { [weak self] in
            guard let self, !Task.isCancelled else { return }
            await runMeasurement()
        }
    }

    private func runMeasurement() async {
        struct InterruptedPaint: Error {}
        func sample(_ text: String) async throws {
            revision += 1
            guard try await render(Draft(source: text), revision: revision) else {
                throw InterruptedPaint()
            }
        }

        let token = session
        defer {
            if session == token {
                measuring = false
                if ready && !Task.isCancelled { update(draft) }
            }
        }
        var samples: [Double] = []
        let source = String(repeating: "山路、溪流与一条安静的小径。\n\n", count: 80)
        do {
            for i in 1...40 {
                let start = CACurrentMediaTime()
                try await Task.sleep(for: debounce)
                try await sample("# 第 \(i) 次编辑\n\n" + source)
                samples.append((CACurrentMediaTime() - start) * 1000)
            }
            let long = String(repeating: source, count: 30)
            for suffix in ["", "山顶", "返程"] {
                try await sample(long + suffix)
            }
            // Leave the long revision visible for sampling WebContent in Instruments.
            try await Task.sleep(for: .seconds(2))
            metrics = "模拟 40 次 P95 \(p95(samples)) ms · 长文 \(long.utf8.count) B"
            if let coldBytes { metrics += " · 首次读取 \(coldBytes) B" }
        } catch {
            if !Task.isCancelled { metrics = "测量中断" }
        }
    }

    func stop(_ reason: String = "预览已停止") {
        guard navigation != nil else { return }
        session = UUID().uuidString
        navigation = nil
        cancelPending()
        ready = false
        measuring = false
        draft = Draft(source: "")
        webView.navigationDelegate = nil
        webView.alpha = 0
        webView.stopLoading()
        webView.loadHTMLString("", baseURL: nil)
        status = reason
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if navigation === self.navigation { stop("页面载入失败") }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if navigation === self.navigation { stop("无法连接预览页") }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === self.webView, navigation != nil else { return }
        // Only bundled content can be restarted without renewed user consent.
        // Re-handshake once, using the author's latest draft, never benchmark data.
        guard bundle != nil, !recovered else {
            stop("页面进程已结束，请重新载入")
            return
        }
        recovered = true
        loadDocument()
    }
}
