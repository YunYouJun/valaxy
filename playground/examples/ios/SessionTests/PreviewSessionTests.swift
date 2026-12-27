import WebKit
import XCTest
@testable import ValaxyPreview

final class PreviewSessionTests: XCTestCase {
    @MainActor
    private func waitUntil(_ predicate: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(35)
        while !predicate() {
            guard ContinuousClock.now < deadline else { throw URLError(.timedOut) }
            try await Task.sleep(for: .milliseconds(25))
        }
    }

    @MainActor
    func testBundledRecoveryDuringMeasurement() async throws {
        let site = try BundledSite(theme: "yun")
        let url = try XCTUnwrap(URL(string: "valaxy-preview://bundle/embed/index.html"))
        let session = PreviewSession(endpoint: url, buildID: site.buildID, bundle: site)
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
