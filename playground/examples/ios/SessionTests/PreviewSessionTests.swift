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
        let session = try await interruptHandshake(reject: true)
        session.stop()
        session.webViewWebContentProcessDidTerminate(session.webView)
        XCTAssertEqual(session.status, "预览已停止")
        XCTAssertNil(session.webView.navigationDelegate)
        XCTAssertFalse(session.reloadBundled(.init(source: "# Ignored")))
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

    @MainActor
    func testBundledRecoveryDuringMeasurement() async throws {
        let session = try makeSession()
        defer { session.stop() }
        let view = session.webView
        session.update(.init(source: "# First draft"))
        try await waitUntil { session.status == "已更新 · v1" && view.title == "First draft" }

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
