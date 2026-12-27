import WebKit
import XCTest
@testable import ValaxyPreview

final class PreviewSessionTests: XCTestCase {
    @MainActor
    private func makeSession(buildID: String? = nil) throws -> PreviewSession {
        let site = try BundledSite(theme: "yun")
        let url = try XCTUnwrap(URL(string: "valaxy-preview://bundle/embed/index.html"))
        return PreviewSession(endpoint: url, buildID: buildID ?? site.buildID, bundle: site)
    }

    @MainActor
    private func waitUntil(_ predicate: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(35)
        while !predicate() {
            guard ContinuousClock.now < deadline else { throw URLError(.timedOut) }
            try await Task.sleep(for: .milliseconds(25))
        }
    }

    // Intercept only the next bundled hello. Recovery uses the unmodified theme.
    @MainActor
    private func interruptHandshake(reject: Bool) async throws -> PreviewSession {
        let session = try makeSession()
        let view = session.webView
        session.update(.init(source: "# First draft"))
        try await waitUntil { session.status == "已更新 · v1" && view.title == "First draft" }

        let controller = view.configuration.userContentController
        let script = """
            window.addEventListener("valaxy-preview-ready", () => {
              window.valaxyPreview.receive = message => {
                if (message.type !== "hello") throw new Error("Unexpected render")
                document.title = "Pending hello"
                if (\(reject)) throw new Error("Interrupted hello")
                window.pendingHello = new Promise(() => {})
                return window.pendingHello
              }
            }, { once: true })
            """
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        defer { controller.removeAllUserScripts() }
        XCTAssertTrue(session.reloadBundled(.init(source: "# Reloaded draft")))
        try await waitUntil {
            reject ? session.status.hasPrefix("握手") : view.title == "Pending hello"
        }
        XCTAssertFalse(session.ready)
        return session
    }

    @MainActor
    func testHandshakeErrorBeforeTermination() async throws {
        let session = try await interruptHandshake(reject: true)
        defer { session.stop() }
        let view = session.webView
        let delegate = try XCTUnwrap(view.navigationDelegate)
        session.update(.init(source: "# Latest draft"), fromInput: true)
        delegate.webViewWebContentProcessDidTerminate?(view)
        try await waitUntil { session.status == "已更新 · v1" && view.title == "Latest draft" }
        XCTAssertTrue(session.inputTiming.isEmpty)
    }

    @MainActor
    func testTerminationWhileHandshakeIsPending() async throws {
        let session = try await interruptHandshake(reject: false)
        defer { session.stop() }
        let view = session.webView
        XCTAssertEqual(session.status, "正在载入…")
        session.webViewWebContentProcessDidTerminate(view)
        try await waitUntil { session.status == "已更新 · v1" && view.title == "Reloaded draft" }
    }

    @MainActor
    func testHandshakeErrorWithoutTerminationTimesOut() async throws {
        let session = try await interruptHandshake(reject: true)
        defer { session.stop() }
        XCTAssertEqual(session.status, "握手中断，等待页面恢复…")
        try await waitUntil { session.webView.navigationDelegate == nil }
        XCTAssertEqual(session.status, "握手超时，请重新载入")
        XCTAssertFalse(session.ready)
    }

    @MainActor
    func testStopDisarmsInterruptedHandshake() async throws {
        weak var stoppedSession: PreviewSession?
        weak var stoppedView: WKWebView?
        do {
            let session = try await interruptHandshake(reject: true)
            stoppedSession = session
            stoppedView = session.webView
            session.stop()
            session.webViewWebContentProcessDidTerminate(session.webView)
            XCTAssertEqual(session.status, "预览已停止")
            XCTAssertNil(session.webView.navigationDelegate)
            XCTAssertFalse(session.reloadBundled(.init(source: "# Ignored")))
        }
        try await waitUntil { stoppedSession == nil && stoppedView == nil }
    }

    @MainActor
    func testBuildMismatchStopsWithoutRecovery() async throws {
        let session = try makeSession(buildID: "other-build")
        defer { session.stop() }
        session.update(.init(source: "# Never render"))
        try await waitUntil { session.status == "握手失败，请检查协议和构建版本" }
        session.webViewWebContentProcessDidTerminate(session.webView)
        XCTAssertNil(session.webView.navigationDelegate)
        XCTAssertFalse(session.ready)
        XCTAssertFalse(session.reloadBundled(.init(source: "# Ignored")))
    }

    // The offscreen test view has no display clock. Let the theme render, then
    // hide the page before scheduling (0), or while waiting on frame 1 or 2.
    @MainActor
    private func simulateVisibility(_ view: WKWebView, hideOnFrame: Int) async throws {
        _ = try await view.callAsyncJavaScript("""
            const receive = window.valaxyPreview.receive
            window.valaxyPreview.receive = async message => {
              const reply = await receive(message)
              window.valaxyPreview.receive = receive
              let hidden = hideOnFrame === 0
              let frame = 0
              const pending = new Map()
              Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
              window.requestAnimationFrame = callback => {
                const id = ++frame
                pending.set(id, callback)
                queueMicrotask(() => {
                  if (!pending.has(id)) return
                  if (id === hideOnFrame) {
                    hidden = true
                    document.dispatchEvent(new Event('visibilitychange'))
                  } else if (!hidden) {
                    pending.delete(id)
                    callback(performance.now())
                  }
                })
                return id
              }
              window.cancelAnimationFrame = id => pending.delete(id)
              window.showPage = () => {
                const clean = hidden && frame === hideOnFrame && pending.size === 0
                hidden = false
                document.dispatchEvent(new Event('visibilitychange'))
                return clean
              }
              return reply
            }
            return true
            """, arguments: ["hideOnFrame": hideOnFrame], contentWorld: .page)
    }

    @MainActor
    private func showPageAndCheckFrames(_ view: WKWebView) async throws {
        let clean = try await view.callAsyncJavaScript("return window.showPage()", contentWorld: .page)
        XCTAssertEqual(clean as? Bool, true)
    }

    @MainActor
    func testPageAlreadyHiddenDoesNotCollectSamples() async throws {
        let session = try makeSession()
        defer { session.stop() }
        session.update(.init(source: "# First draft"))
        try await waitUntil { session.status == "已更新 · v1" }

        try await simulateVisibility(session.webView, hideOnFrame: 0)
        session.update(.init(source: "# Hidden draft"), fromInput: true)
        try await waitUntil { session.status == "已更新 · v2" }
        XCTAssertTrue(session.inputTiming.isEmpty)
        session.measure()
        try await waitUntil { !session.measuring }
        XCTAssertEqual(session.metrics, "测量中断")
        try await showPageAndCheckFrames(session.webView)
        try await waitUntil { session.status == "已更新 · v4" && session.webView.title == "Hidden draft" }
    }

    @MainActor
    func testPageHiddenWhileAwaitingPaint() async throws {
        let session = try makeSession()
        defer { session.stop() }
        let view = session.webView
        XCTAssertFalse(session.canMeasure)
        session.update(.init(source: "# First draft"))
        try await waitUntil { session.status == "已更新 · v1" }
        XCTAssertTrue(session.canMeasure)

        try await simulateVisibility(view, hideOnFrame: 1)
        session.update(.init(source: "# In flight"), fromInput: true)
        try await waitUntil { session.status != "已更新 · v1" }
        XCTAssertEqual(session.status, "已更新 · v2")
        XCTAssertTrue(session.inputTiming.isEmpty)
        XCTAssertTrue(session.ready)
        guard session.ready else { return }
        try await showPageAndCheckFrames(view)
        session.update(.init(source: "# After return"), fromInput: true)
        try await waitUntil { session.status == "已更新 · v3" && view.title == "After return" }
        XCTAssertTrue(session.inputTiming.hasSuffix("· 1 次"))
    }

    @MainActor
    func testPageHiddenDuringMeasurementRestoresDraft() async throws {
        let session = try makeSession()
        defer { session.stop() }
        session.update(.init(source: "# Original"))
        try await waitUntil { session.status == "已更新 · v1" }

        try await simulateVisibility(session.webView, hideOnFrame: 2)
        session.measure()
        session.update(.init(source: "# Latest draft"), fromInput: true)
        try await waitUntil { !session.measuring }
        XCTAssertEqual(session.metrics, "测量中断")
        XCTAssertTrue(session.ready)
        guard session.ready else { return }
        try await waitUntil { session.status == "已更新 · v3" && session.webView.title == "Latest draft" }
        try await showPageAndCheckFrames(session.webView)
    }

    @MainActor
    func testBundledRecoveryDuringMeasurement() async throws {
        let session = try makeSession()
        defer { session.stop() }
        let view = session.webView
        session.update(.init(source: "# First draft"))
        try await waitUntil { session.status == "已更新 · v1" && view.title == "First draft" }

        // Hold the reply after rendering the first sample so the termination
        // happens during measurement even when this offscreen view is hidden.
        _ = try await view.callAsyncJavaScript("""
            const receive = window.valaxyPreview.receive
            window.valaxyPreview.receive = async message => {
              await receive(message)
              window.pendingSample = new Promise(() => {})
              return window.pendingSample
            }
            return true
            """, contentWorld: .page)
        session.measure()
        try await waitUntil { view.title?.contains("次编辑") == true }
        XCTAssertTrue(session.measuring)
        session.update(.init(source: "# Latest draft"), fromInput: true)
        // Exercise the public delegate callback without killing a simulator process.
        session.webViewWebContentProcessDidTerminate(view)
        XCTAssertFalse(session.measuring)
        XCTAssertFalse(session.ready)
        try await waitUntil { session.status == "已更新 · v1" && view.title == "Latest draft" }
        XCTAssertTrue(session.metrics.isEmpty)
        XCTAssertTrue(session.inputTiming.isEmpty)

        // A second termination cannot start an unbounded loop or revive a stopped session.
        session.webViewWebContentProcessDidTerminate(view)
        XCTAssertFalse(session.ready)
        XCTAssertFalse(session.reloadBundled(.init(source: "# Ignored")))
        XCTAssertEqual(session.status, "页面进程已结束，请重新载入")
    }
}
