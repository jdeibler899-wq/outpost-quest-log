import XCTest
@testable import Outpost

/// A stored copy in memory, with other devices writing to it when a test says so.
@MainActor
final class FakeBackend: SyncBackend {
    let name = "fake"
    var user: String? = "u1"
    var copy: SyncCopy?
    var beforePush: (() -> Void)?
    var pushes = 0
    private var count = 0
    func account() async throws -> String? { user }
    func version() async throws -> String? { copy?.version }
    func pull() async throws -> SyncCopy? { copy }
    func push(_ json: String, savedAt: Double, over version: String?) async throws -> String {
        beforePush?(); beforePush = nil
        guard copy?.version == version else { throw SyncConflict() }
        pushes += 1
        return put(json)
    }
    @discardableResult func put(_ json: String) -> String { count += 1; copy = SyncCopy(json: json, version: "v\(count)"); return "v\(count)" }
}

@MainActor
final class OutpostTests: XCTestCase {
    private func folder() -> URL { FileManager.default.temporaryDirectory.appending(path: UUID().uuidString) }
    private func model(_ backends: [any SyncBackend] = [], in folder: URL? = nil) -> AppModel { AppModel(folder: folder ?? self.folder(), backends: backends, defaults: UserDefaults(suiteName: "tests-\(UUID().uuidString)")!) }
    private func titles(_ m: AppModel) -> [String] { (m.today.open + m.today.undated + m.today.late).map(\.title).sorted() }

    func testAddFinishUndoAndReopen() {
        let place = folder(), m = model(in: place)
        m.add("read a book, buy milk", [])
        XCTAssertEqual(m.today.undated.count, 2)
        m.finish(m.today.undated[0])
        XCTAssertEqual(m.today.finished.count, 1)
        XCTAssertEqual(model(in: place).today.finished.count, 1, "saved to disk")
        m.undo()
        XCTAssertEqual(m.today.finished.count, 0)
    }

    func testListsAndUpcoming() {
        let place = folder(), m = model(in: place)
        m.addList("Groceries")
        let id = m.lists().current!
        m.addEntries(id, "milk, eggs")
        m.toggleEntry(m.lists().items[0].id)
        XCTAssertEqual(model(in: place).lists().open, "eggs", "saved to disk")
        m.clearChecked(id)
        XCTAssertEqual(m.lists().items.map(\.text), ["eggs"])
        m.add("dentist tomorrow 3pm", [["alert": "60"]])
        XCTAssertEqual(m.upcoming().first?.title, "Tomorrow")
        XCTAssertEqual(m.upcoming().first?.quests.map(\.title), ["Dentist"])
    }

    func testDamagedFileIsKept() throws {
        let place = folder()
        try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
        try "{broken".write(to: place.appending(path: "quests.json"), atomically: true, encoding: .utf8)
        model(in: place).add("New", [])
        let files = try FileManager.default.contentsOfDirectory(atPath: place.path)
        XCTAssertTrue(files.contains { $0.contains("damaged") }, "\(files)")
    }

    func testUnreadableFileIsNeverReplaced() throws {
        let place = folder(), file = place.appending(path: "quests.json")
        model(in: place).add("Keep me", [])
        try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: file.path)
        let m = model(in: place)
        m.add("Lost", [])
        try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: file.path)
        XCTAssertTrue(try String(contentsOf: file, encoding: .utf8).contains("Keep me"))
        XCTAssertFalse(try String(contentsOf: file, encoding: .utf8).contains("Lost"))
    }

    func testTwoDevicesMeet() async {
        let cloud = FakeBackend()
        let phone = model([cloud]), mac = model([cloud])
        phone.add("From phone", []); mac.add("From mac", [])
        var fine = await phone.engine.sync(); XCTAssertTrue(fine)
        fine = await mac.engine.sync(); XCTAssertTrue(fine)
        await phone.engine.sync()
        XCTAssertEqual(titles(phone), ["From mac", "From phone"])
        XCTAssertEqual(titles(mac), titles(phone))
        let pushes = cloud.pushes
        await phone.engine.sync(); await mac.engine.sync(); await phone.engine.sync()
        XCTAssertEqual(cloud.pushes, pushes, "devices that agree stop writing")
    }

    func testAnotherDeviceSavesFirst() async {
        let cloud = FakeBackend()
        let phone = model([cloud]), other = model()
        other.add("Other device", [])
        phone.add("Mine", [])
        cloud.beforePush = { cloud.put(other.currentCopy().json) }
        let fine = await phone.engine.sync()
        XCTAssertTrue(fine)
        XCTAssertEqual(titles(phone), ["Mine", "Other device"])
        XCTAssertTrue(cloud.copy!.json.contains("Mine") && cloud.copy!.json.contains("Other device"))
    }

    func testChangeWhileSendingIsSentToo() async {
        let cloud = FakeBackend()
        let phone = model([cloud])
        phone.add("first", [])
        cloud.beforePush = { phone.add("Second", []) }
        await phone.engine.sync()
        XCTAssertTrue(cloud.copy!.json.contains("Second"))
    }

    func testTwoBackendsPassChangesOn() async {
        let a = FakeBackend(), b = FakeBackend()
        let web = model([a]), phone = model([a, b])
        web.add("From website", []); await web.engine.sync()
        await phone.engine.sync()
        XCTAssertTrue(b.copy!.json.contains("From website"))
    }

    func testDeleteReachesOtherDevice() async {
        let cloud = FakeBackend()
        let phone = model([cloud]), mac = model([cloud])
        phone.add("gone soon", []); await phone.engine.sync(); await mac.engine.sync()
        mac.delete(mac.today.undated[0].questID)
        await mac.engine.sync(); await phone.engine.sync()
        XCTAssertEqual(titles(phone), [])
    }

    func testSignedOutDoesNothing() async {
        let cloud = FakeBackend(); cloud.user = nil
        let m = model([cloud]); m.add("x", [])
        let fine = await m.engine.sync()
        XCTAssertTrue(fine)
        XCTAssertNil(cloud.copy)
    }

    // MARK: alerts

    private func alert(_ key: String, fire: Double, at: Double) -> PlannedAlert {
        PlannedAlert(key: key, id: key, day: "2026-12-26", fire: fire, at: at, title: key, body: "early", lateBody: "Now", repeats: false)
    }

    func testAlertPlan() {
        let now = Date(timeIntervalSince1970: 1_000_000), t = 1_000_000_000.0, min = 60_000.0
        let list = [alert("ahead", fire: t + 5 * min, at: t + 15 * min), alert("short", fire: t - 5 * min, at: t + 5 * min), alert("past", fire: t - 9 * min, at: t - min)]
        let plan = Alerts.plan(list, planned: [:], now: now)
        XCTAssertEqual(plan.map(\.body), ["early", "Now"])
        XCTAssertEqual(Set(plan.map(\.alert.key)), ["ahead", "short"])
        // its early alert was already shown, so it isn't shown twice
        XCTAssertEqual(Alerts.plan(list, planned: ["short": t - 5 * min], now: now).map(\.alert.key), ["ahead"])
        // planned for its own time and still to come: stays
        XCTAssertEqual(Alerts.plan(list, planned: ["short": t + 5 * min], now: now).count, 2)
        let many = (0..<200).map { alert("a\($0)", fire: t + Double(200 - $0) * min, at: t + 300 * min) }
        let capped = Alerts.plan(many, planned: [:], now: now)
        XCTAssertEqual(capped.count, Alerts.limit)
        XCTAssertEqual(capped.first?.alert.key, "a199", "soonest first")
    }

    // MARK: Firestore

    func testFirestoreValues() throws {
        let original: [String: Any] = ["s": "a", "ms": 1_798_000_000_000.0, "half": 0.5, "yes": true, "list": ["x", 1], "map": ["k": "v"], "none": NSNull()]
        let encoded = Firestore.encode(original)
        let text = String(decoding: try JSONSerialization.data(withJSONObject: encoded), as: UTF8.self)
        XCTAssertTrue(text.contains("\"integerValue\":\"1798000000000\""), text)
        XCTAssertTrue(text.contains("\"booleanValue\":true"), text)
        XCTAssertEqual(Firestore.decode(encoded) as? NSDictionary, original as NSDictionary)
    }

    func testDates() {
        XCTAssertEqual(Stamp.day(Stamp.date(day: "2026-03-08", time: "17:30")!), "2026-03-08")
        XCTAssertEqual(Stamp.time(Stamp.date(day: "2026-03-08", time: "17:30")!), "17:30")
        XCTAssertEqual(Stamp.weekday("2026-12-27"), 0)
    }

    func testThemes() {
        XCTAssertEqual(Theme.all.count, 12)
        XCTAssertTrue(Theme.all.allSatisfy { $0.colors.count >= 20 })
    }

    func testBuildNamesTheICloudContainer() { XCTAssertEqual(AppConfig.iCloudContainer, "iCloud.com.jdeibler.outpost") }
}
