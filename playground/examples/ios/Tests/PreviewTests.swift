import XCTest

final class PreviewTests: XCTestCase {
    @MainActor
    private func assertReady(_ app: XCUIApplication) {
        let ready = NSPredicate(format: "label == %@", "已更新 · v1")
        let received = XCTNSPredicateExpectation(predicate: ready, object: app.staticTexts["preview-status"])
        XCTAssertEqual(XCTWaiter.wait(for: [received], timeout: 35), .completed, app.staticTexts["preview-status"].label)
    }

    @MainActor
    private func tap(_ button: XCUIElement) {
        let enabled = NSPredicate(format: "isHittable == true AND isEnabled == true")
        let available = XCTNSPredicateExpectation(predicate: enabled, object: button)
        XCTAssertEqual(XCTWaiter.wait(for: [available], timeout: 10), .completed)
        button.tap()
    }

    @MainActor
    func testEditingReloadAndThemeSwitch() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        let editor = app.textViews["draft-editor"]
        let text = "Mountain trail"
        let previews = app.webViews.matching(identifier: "preview-webview")
        let previewText = previews.firstMatch.descendants(matching: .staticText)
            .matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch

        assertReady(app)
        XCTAssertTrue(editor.waitForExistence(timeout: 5))
        // Type below the YAML block. A heading inside frontmatter is a comment.
        editor.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.95)).tap()
        // Both lazy modules must also work from the bundled URL scheme.
        // A load error would replace the ready status with a diagnostic on reload.
        editor.typeText("\n\n## " + text + "\n\n~~~ts\nconst n = 1\n~~~\n\n$x^2$\n\n")
        XCTAssertTrue(app.staticTexts["input-timing"].waitForExistence(timeout: 10))
        XCTAssertTrue(previewText.waitForExistence(timeout: 10))

        for action in ["重载", "Press", "Yun"] {
            if action == "Press" {
                tap(app.buttons["测量"])
                XCTAssertTrue(app.buttons["测量中…"].waitForExistence(timeout: 2))
            }
            tap(app.buttons[action])
            assertReady(app)
            XCTAssertFalse(app.staticTexts["preview-metrics"].exists)
            XCTAssertTrue(previewText.waitForExistence(timeout: 10))
            XCTAssertEqual(previews.count, 1)
            XCTAssertTrue((editor.value as? String)?.contains(text) == true)
        }
    }

    @MainActor
    func testBundledThemeMeasurements() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launch()
        for theme in ["Yun", "Press"] {
            if theme == "Press" { tap(app.buttons[theme]) }
            assertReady(app)
            tap(app.buttons["测量"])
            let result = app.staticTexts["preview-metrics"]
            XCTAssertTrue(result.waitForExistence(timeout: 60))
            let metrics = result.label
            XCTAssertTrue(metrics.contains("模拟 40 次 P95"))
            XCTAssertTrue(metrics.contains("长文 105600 B"))
            XCTAssertTrue(metrics.contains("首次读取"))
            let attachment = XCTAttachment(string: metrics)
            attachment.name = theme
            attachment.lifetime = .keepAlways
            add(attachment)
            let restored = app.webViews.firstMatch.descendants(matching: .staticText)
                .matching(NSPredicate(format: "label CONTAINS %@", "穿过茶园")).firstMatch
            XCTAssertTrue(restored.waitForExistence(timeout: 10))
        }
    }
}
