import XCTest

final class WarmRoomLifecycleTests: XCTestCase {
    struct Metrics: Decodable {
        var joins: Int
        var resumes: Int
        var snapshots: Int
        var failures: Int
        var lastQuery: String
        var guests: Int
        var queued: Int
    }

    private let fixture = URL(string: "https://127.0.0.1:18443")!

    private func metrics(arm: Bool = false) async throws -> Metrics {
        var request = URLRequest(url: fixture.appendingPathComponent(arm ? "qa/arm" : "qa/metrics"))
        request.httpMethod = arm ? "POST" : "GET"
        request.timeoutInterval = 5
        let (data, response) = try await URLSession.shared.data(for: request)
        XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
        return try JSONDecoder().decode(Metrics.self, from: data)
    }

    @MainActor
    private func find(_ app: XCUIApplication, _ label: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
    }

    @MainActor
    private func tap(_ app: XCUIApplication, _ label: String, timeout: TimeInterval = 25) {
        let element = find(app, label)
        XCTAssertTrue(element.waitForExistence(timeout: timeout), "Missing " + label)
        element.tap()
    }

    @MainActor
    private func capture(_ name: String) {
        let screenshot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        screenshot.name = name
        screenshot.lifetime = .keepAlways
        add(screenshot)
    }

    @MainActor
    func testWarmBackgroundThenRecoverAndQueue() async throws {
        continueAfterFailure = false
        let initialHealth = try await metrics()
        XCTAssertEqual(initialHealth.guests, 0, "Native test must begin in a fresh fixture")
        print("PASS: native Simulator can reach isolated TLS fixture before launching KaraBooth.")
        let app = XCUIApplication(bundleIdentifier: "com.thepropervolume.karaoke")
        app.launch()
        tap(app, "Continue as Guest")
        let code = app.textFields.matching(NSPredicate(format: "label == %@", "Room code or invitation link")).firstMatch
        XCTAssertTrue(code.waitForExistence(timeout: 20))
        code.tap()
        code.typeText("qa-native-lifecycle\n")
        let singer = app.textFields.matching(NSPredicate(format: "label == %@", "Singer name")).firstMatch
        XCTAssertTrue(singer.waitForExistence(timeout: 25))
        let initialName = singer.value as? String ?? ""
        if initialName.isEmpty || initialName == "Singer name" {
            singer.tap()
            singer.typeText("Lifecycle QA")
            XCTAssertEqual(singer.value as? String, "Lifecycle QA")
        }
        XCTAssertFalse((singer.value as? String ?? "").isEmpty)
        XCTAssertNotEqual(singer.value as? String, "Singer name")
        // Dismiss the keyboard before reaching the agreement and submit button.
        if app.keyboards.firstMatch.exists {
            let heading = app.staticTexts.matching(NSPredicate(format: "label == %@", "Join Room")).firstMatch
            if heading.isHittable { heading.tap() }
        }
        let agreement = app.switches.matching(NSPredicate(format: "label == %@", "I agree to the Room Rules")).firstMatch
        XCTAssertTrue(agreement.waitForExistence(timeout: 15))
        if String(describing: agreement.value ?? "") != "1" {
            // WKWebView exposes the entire row as a switch; target the actual
            // checkbox glyph rather than its static text or row midpoint.
            agreement.coordinate(withNormalizedOffset: CGVector(dx: 0.04, dy: 0.5)).tap()
        }
        guard String(describing: agreement.value ?? "") == "1" else {
            capture("room_rules_toggle_failed")
            XCTFail("The native test did not check Room Rules.")
            return
        }
        let join = app.buttons.matching(NSPredicate(format: "label == %@", "Join Room")).firstMatch
        XCTAssertTrue(join.waitForExistence(timeout: 20))
        guard join.isEnabled else {
            capture("join_button_disabled")
            XCTFail("Join Room remained disabled after the test name and agreement.")
            return
        }
        join.tap()
        guard find(app, "Queue").waitForExistence(timeout: 25) else {
            capture("join_navigation_failed")
            print("KaraBooth accessibility at failed join:", app.debugDescription)
            let counters = try await metrics()
            XCTFail("Queue did not appear after Join Room. Host joins: \(counters.joins); snapshots: \(counters.snapshots).")
            return
        }
        let tip = find(app, "Got it")
        if tip.exists && tip.isHittable { tip.tap() }
        let notNow = find(app, "Not Now")
        if notNow.exists && notNow.isHittable { notNow.tap() }
        tap(app, "Search")
        let search = app.searchFields.matching(NSPredicate(format: "label == %@", "Song or artist")).firstMatch
        let input = search.exists ? search : app.textFields.matching(NSPredicate(format: "label == %@", "Song or artist")).firstMatch
        XCTAssertTrue(input.waitForExistence(timeout: 25))
        input.tap()
        input.typeText("  Native Resume  \n")
        XCTAssertTrue(find(app, "Options for Native Resume Test").waitForExistence(timeout: 30))
        let before = try await metrics()
        XCTAssertEqual(before.joins, 1)
        XCTAssertEqual(before.guests, 1)
        XCTAssertGreaterThan(before.snapshots, 0)
        XCTAssertEqual(before.lastQuery, "Native Resume")
        capture("joined_search_before_background")
        let start = Date()
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(app.wait(for: .runningBackgroundSuspended, timeout: 60) ||
            app.state == .runningBackground, "App should remain warm in the background")
        let remaining = max(0, 60 - Date().timeIntervalSince(start))
        try await Task.sleep(nanoseconds: UInt64(remaining * 1_000_000_000))
        XCTAssertNotEqual(app.state, .notRunning, "App terminated rather than remaining warm")
        let foreground = try await metrics(arm: true)
        app.activate()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 15))
        // Observe recovery at the actual authority, not only the remembered UI.
        var after = try await metrics()
        let deadline = Date().addingTimeInterval(35)
        while (after.failures <= foreground.failures || after.snapshots <= foreground.snapshots) && Date() < deadline {
            try await Task.sleep(nanoseconds: 1_000_000_000)
            after = try await metrics()
        }
        XCTAssertEqual(after.failures, foreground.failures + 1)
        XCTAssertGreaterThan(after.snapshots, foreground.snapshots)
        XCTAssertEqual(after.joins, before.joins)
        XCTAssertEqual(after.guests, 1)
        XCTAssertTrue(find(app, "In Room").waitForExistence(timeout: 20))
        XCTAssertTrue(find(app, "Options for Native Resume Test").waitForExistence(timeout: 20))
        capture("joined_search_after_foreground_recovery")
        tap(app, "Options for Native Resume Test")
        tap(app, "Add to Queue")
        var result = try await metrics()
        let queueDeadline = Date().addingTimeInterval(25)
        while result.queued == 0 && Date() < queueDeadline {
            try await Task.sleep(nanoseconds: 1_000_000_000)
            result = try await metrics()
        }
        XCTAssertEqual(result.queued, 1)
        XCTAssertEqual(result.joins, 1)
        XCTAssertEqual(result.guests, 1)
        print("PASS: 60s warm native background, one failed foreground snapshot, fresh authority snapshot, same guest, exact trimmed search and one committed queue item.")
        capture("request_after_reconnect")
    }
}
