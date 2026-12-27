import Observation
import SwiftUI

enum Page: String, Hashable, CaseIterable {
    case today, upcoming, calendar, lists, progress, settings
    var name: String { rawValue.capitalized }
}

/// What a sheet is editing.
enum Editing: Identifiable {
    case newQuest(QuestDraft)
    case quest(id: String, occ: String?, draft: QuestDraft)
    case habit(id: String?, draft: HabitDraft)
    var id: String {
        switch self {
        case .newQuest: "new"
        case .quest(let id, let occ, _): id + (occ ?? "")
        case .habit(let id, _): "habit" + (id ?? "")
        }
    }
}

/// The app's state: owns the shared core, saves it to disk after every change,
/// and keeps alerts and sync up to date with it.
@MainActor @Observable
final class AppModel {
    static let shared = AppModel()

    struct Toast: Equatable { var id = UUID(); var message: String; var undo: Bool; var show: String? }

    private(set) var today = TodayData()
    private(set) var settings = SettingsData()
    /// Goes up with every change, so pages that ask the core directly redraw.
    private(set) var revision = 0
    private(set) var inbox = InboxData()
    private(set) var permission = Alerts.Permission.notAsked
    private(set) var syncProblem: String?
    var toast: Toast?
    var editing: Editing?
    /// The quest being edited in its own row on Today.
    struct Inline { var id: String; var draft: QuestDraft }
    var inline: Inline?
    var page = Page.today { didSet { if page != .today { inline = nil } } }
    var calendarDay = ""
    var addFocus = 0
    /// The list on screen.
    var listID = UserDefaults.standard.string(forKey: "list") { didSet { UserDefaults.standard.set(listID, forKey: "list") } }

    let account = GoogleAccount()
    let connector: Connector
    private(set) var calendarOn = false
    @ObservationIgnored private var appleCalendar: AppleCalendar
    @ObservationIgnored let alerts = Alerts()
    @ObservationIgnored private let core: Core
    @ObservationIgnored private let file: URL
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private(set) var engine: SyncEngine!
    @ObservationIgnored private var ready = false
    @ObservationIgnored private var syncSoon: Task<Void, Never>?
    @ObservationIgnored private var alertSoon: Task<Void, Never>?
    @ObservationIgnored private var inboxText: String?
    @ObservationIgnored private var inboxAt = Date.distantPast
    @ObservationIgnored private var ticking = false

    var theme: Theme { Theme.named(settings.theme) }

    init(folder: URL? = nil, backends: [any SyncBackend]? = nil, defaults: UserDefaults = .standard, bundle: Bundle = .main, connector: Connector? = nil) {
        self.connector = connector ?? Connector(defaults: defaults)
        do { core = try Core(bundle: bundle) } catch { fatalError("Outpost can't start: \(error)") }
        let folder = folder ?? URL.applicationSupportDirectory.appending(path: "Outpost")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        file = folder.appending(path: "quests.json")
        self.defaults = defaults
        appleCalendar = AppleCalendar(defaults: defaults)
        calendarOn = appleCalendar.isOn
        engine = SyncEngine(backends: backends ?? Self.backends(account), defaults: defaults)
        engine.client = self
        self.connector.model = self
        load()
    }

    /// iCloud joins in by itself once the build names a container.
    private static func backends(_ account: GoogleAccount) -> [any SyncBackend] {
        var list: [any SyncBackend] = [FirestoreBackend(account: account)]
        if let icloud = CloudKitBackend() { list.append(icloud) }
        return list
    }

    // MARK: disk

    /// Read the saved quests. If the file is there but can't be read (a phone
    /// that restarted and is still locked), nothing is saved over it.
    private func load() {
        guard !ready else { return }
        var text: String?
        if FileManager.default.fileExists(atPath: file.path) {
            guard let saved = try? String(contentsOf: file, encoding: .utf8) else { return }
            text = saved
        }
        struct Loaded: Decodable { var fresh: Bool }
        let loaded: Loaded? = ask("load", text)
        if text != nil, loaded?.fresh != false {
            // damaged: keep it aside instead of saving over it
            try? FileManager.default.moveItem(at: file, to: file.deletingPathExtension().appendingPathExtension("damaged-\(Int(Date.now.timeIntervalSince1970)).json"))
        }
        ready = true
        refresh()
    }

    private func save() {
        guard ready else { return }
        do { try Data(currentCopy().json.utf8).write(to: file, options: .atomic) }
        catch { toast = Toast(message: "Couldn’t save on this device. Free up some space.", undo: false) }
    }

    // MARK: asking the core

    private func ask<T: Decodable>(_ name: String, _ args: (any Encodable)?...) -> T? {
        do { return try JSONDecoder().decode(T?.self, from: Data(core.raw(name, args).utf8)) }
        catch { assertionFailure("\(error)"); return nil }
    }

    /// Run a change, save it, and show what happened.
    private func change(_ name: String, _ args: (any Encodable)?...) {
        guard ready else { return }
        guard let raw = try? core.raw(name, args), let outcome = try? JSONDecoder().decode(Outcome.self, from: Data(raw.utf8)) else {
            assertionFailure(name); return
        }
        save()
        refresh()
        if let message = outcome.message { toast = Toast(message: message, undo: outcome.undo, show: outcome.show) }
        if let feel = outcome.feel, settings.haptics { Haptics.play(feel) }
        alertsSoon()
        syncLater()
    }

    func refresh() {
        guard ready else { return }
        if let t: TodayData = ask("todayView") { today = t }
        if let s: SettingsData = ask("settingsView") { settings = s }
        if calendarDay.isEmpty { calendarDay = today.day }
        showInbox()
        revision += 1
    }

    func calendar(_ view: String, _ day: String) -> CalendarData { _ = revision; return ask("calendarView", view, day) ?? CalendarData() }
    func step(_ view: String, _ day: String, _ by: Int) -> String { ask("calendarStep", view, day, by) ?? day }
    func progress() -> ProgressData? { _ = revision; return ask("progressView") }
    func history(_ kind: String, _ id: String) -> [HistoryCell] { ask("historyOf", kind, id) ?? [] }
    func menu(_ id: String, _ occ: String?) -> QuestMenu? { ask("menuFor", id, occ) }
    func preview(_ text: String, _ fixes: [[String: String?]]) -> [Preview] { ask("preview", text, fixes) ?? [] }
    func suggest(_ title: String) -> Suggestion? { ask("suggest", title) }
    func upcoming() -> [UpcomingDay] { _ = revision; return ask("upcomingView") ?? [] }
    func lists() -> ListsData { _ = revision; return ask("listsView", listID) ?? ListsData() }
    var weekForClaude: String { ask("weekForClaude") ?? "" }

    // MARK: quests

    func add(_ text: String, _ fixes: [[String: String?]]) {
        let timed = preview(text, fixes).contains { $0.time != nil && $0.date != nil }
        change("addText", text, fixes)
        if timed { offerAlerts() }
    }
    func add(_ draft: QuestDraft) {
        change("addDraft", draft)
        if draft.time != nil, draft.date != nil { offerAlerts() }
    }
    func save(_ id: String, _ draft: QuestDraft, was: QuestDraft) { change("saveDraft", id, draft, was) }
    func finish(_ q: Quest) { finish(q.questID, q.occ) }
    func finish(_ id: String, _ occ: String?) { change("finish", id, occ) }
    func move(_ id: String, to date: String?) { change("move", id, date) }
    func move(_ id: String, _ m: QuestMenu.Move) { if m.setsTime { change("move", id, m.date, m.time) } else { change("move", id, m.date) } }
    func changeType(_ id: String, _ type: String) { change("changeType", id, type) }
    func keepSuggestion(_ id: String) { change("keepSuggestion", id) }
    func dismissSuggestion(_ id: String) { change("dismissSuggestion", id) }
    func duplicate(_ id: String) { change("duplicate", id) }
    func delete(_ id: String) { change("remove", id) }
    func undo() { change("undo") }

    func newQuest(date: String? = nil, time: String? = nil) {
        if let d: QuestDraft = ask("blankDraft", date ?? today.day, time) { editing = .newQuest(d) }
    }
    func newQuest(from text: String, _ fixes: [[String: String?]]) {
        if let d: QuestDraft = ask("draftFrom", text, fixes) { editing = .newQuest(d) }
    }
    func edit(_ q: Quest) {
        guard page == .today else { return edit(q.questID, q.occ) }
        if let d: QuestDraft = ask("draft", q.questID) { inline = Inline(id: q.id, draft: d) }
    }
    func edit(_ id: String, _ occ: String?) {
        if let d: QuestDraft = ask("draft", id) { editing = .quest(id: id, occ: occ, draft: d) }
    }

    func tickHabit(_ id: String, _ day: String) { change("tickHabit", id, day) }
    func editHabit(_ id: String?) {
        let draft: HabitDraft? = id.flatMap { ask("habit", $0) }
        editing = .habit(id: id, draft: draft ?? HabitDraft())
    }
    func saveHabit(_ id: String?, _ d: HabitDraft) { change("saveHabit", id, d.name, d.perk) }
    func deleteHabit(_ id: String) { change("deleteHabit", id) }
    func fortify() { change("fortifyNow") }
    func acceptBonus() { change("acceptBonus") }

    /// Jump to where a new quest landed.
    func show(_ place: String) {
        if place == "today" { page = .today } else { calendarDay = place; page = .calendar }
    }

    // MARK: lists

    func addList(_ name: String) {
        let before = lists().lists.map(\.id)
        change("addList", name)
        if let new = lists().lists.first(where: { !before.contains($0.id) }) { listID = new.id }
        toast = nil
    }
    func renameList(_ id: String, _ name: String) { change("renameList", id, name) }
    func deleteList(_ id: String) { change("deleteList", id) }
    func addEntries(_ list: String, _ text: String) { change("addEntries", list, text) }
    func toggleEntry(_ id: String) { change("toggleEntry", id) }
    func removeEntry(_ id: String) { change("removeEntry", id) }
    func clearChecked(_ list: String) { change("clearChecked", list) }
    func sendToReminders(_ name: String, _ items: [String]) async {
        do {
            let added = try await RemindersExport.add(items, to: name)
            toast = Toast(message: added == 0 ? "Reminders already has these" : "\(added) added to \(name) in Reminders", undo: false)
        } catch { toast = Toast(message: error.localizedDescription, undo: false) }
    }

    // MARK: settings

    func setTheme(_ id: String) { change("setTheme", id) }
    func setHaptics(_ on: Bool) { change("setHaptics", on) }
    func setDayEnd(_ hour: Int) { change("setDayEnd", hour) }
    func renameArea(_ id: String, _ name: String) { change("renameArea", id, name) }
    func deleteEverything() { change("reset") }

    struct Backup: Decodable { var name: String; var json: String }
    func backup() -> Backup? { ask("backup") }
    func readBackup(_ json: String) -> Int? { struct R: Decodable { var items: Int }; let r: R? = ask("readBackup", json); return r?.items }
    /// Whether changes here reach other devices, through iCloud or a Google sign-in.
    var synced: Bool { account.user != nil || AppConfig.iCloudContainer != nil }
    // a restore on a synced device has to replace the synced copy too, or that copy wins back
    func restore(_ json: String) { change("restore", json, synced) }
    func addBackup(_ json: String) { change("addBackup", json) }

    // MARK: alerts

    func setAlerts(lead: Int?) async {
        if let lead {
            let allowed = await alerts.ask()
            permission = await alerts.permission()
            guard allowed else { return }
            change("setAlerts", true, lead)
        } else { change("setAlerts", false) }
    }

    /// Picking a time for one quest turns alerts on, so the choice isn't
    /// silently ignored. Returns what stands in the way, if anything.
    func alertPicked(_ value: String, timed: Bool) async -> String? {
        guard value != "", value != "none" else { return nil }
        let allowed = await alerts.ask()
        permission = await alerts.permission()
        guard allowed else { return "Allow notifications for Outpost in Settings" }
        if !settings.alertsOn { change("setAlerts", true, settings.alertLead) }
        return timed ? nil : "Add a time to get the alert"
    }

    /// Alerts are what this app is for, so the first quest with a time asks for
    /// them. Turning them off in Settings is remembered.
    private func offerAlerts() {
        guard settings.alertsOn || settings.untouched else { return }
        Task {
            guard await alerts.permission() == .notAsked else { return }
            let allowed = await alerts.ask()
            permission = await alerts.permission()
            if allowed, !settings.alertsOn { change("setAlerts", true, settings.alertLead) } else { alertsSoon() }
        }
    }

    private func alertsSoon() {
        alertSoon?.cancel()
        alertSoon = Task {
            try? await Task.sleep(for: .milliseconds(300))
            if !Task.isCancelled { await updateAlerts() }
        }
    }
    func updateAlerts() async {
        guard ready else { return }
        permission = await alerts.permission()
        let now = Date.now.timeIntervalSince1970 * 1000
        let list: [PlannedAlert] = permission == .allowed ? ask("alerts", now, now + Alerts.horizon * 1000, 150) ?? [] : []
        await alerts.update(list) { [weak self] quest, day in self?.ask("openQuest", quest, day) ?? true }
    }

    /// A tap or a button on an alert, possibly with the app closed until now.
    private func answer(_ quest: String, _ day: String, _ action: Alerts.Action?) async {
        load()
        guard ready else { return }
        switch action {
        case .finish: change("finishFromAlert", quest, day)
        case .tomorrow: change("moveToTomorrow", quest)
        case .snooze: return
        case nil: page = .today; edit(quest, day); return
        }
        await updateAlerts()
        await syncNow()
    }

    // MARK: sync and time

    func start() {
        alerts.handle = { [weak self] in await self?.answer($0, $1, $2) }
        alerts.start()
        connector.start()
        #if os(macOS)
        if defaults.bool(forKey: "claude-link") { setClaude(true) }
        #endif
    }

    /// Called when the app comes to the front and every 20 seconds while it is there.
    func tick() async {
        load()
        guard ready, !ticking else { return }
        ticking = true
        defer { ticking = false }
        await syncNow(atMost: 6)
        closeDays()
        refresh()
        await updateAlerts()
        if permission == .notAsked, settings.alertsOn { offerAlerts() }
        if Date.now.timeIntervalSince(inboxAt) > 300 { await loadInbox() }
        await connector.sync()
    }

    /// End finished days. Synced quests come in first, so something finished on
    /// another device isn't counted as missed here.
    private func closeDays() {
        guard ask("dayOver") == true else { return }
        change("closeDays")
    }

    func syncNow() async {
        let fine = await engine.sync()
        syncProblem = fine ? nil : account.expired ? "Sign in with Google again to keep syncing." : "Can’t reach your synced quests. Trying again."
        syncCalendar()
    }

    // MARK: Claude from anywhere (Connector.swift)

    func connectorCopy() -> (snapshot: String, savedAt: Double)? {
        guard ready, let snapshot = try? core.raw("claudeSnapshot", []) else { return nil }
        return (snapshot, currentCopy().savedAt)
    }
    /// Carry out what Claude asked for; returns how each change went, to send back.
    func remoteApply(_ changes: [Connector.Change]) -> [Any] {
        guard ready, let raw = try? core.raw("remoteApply", [changes]) else { return [] }
        save()
        refresh()
        if let outcome = try? JSONDecoder().decode(Outcome.self, from: Data(raw.utf8)), let message = outcome.message {
            toast = Toast(message: message, undo: outcome.undo)
        }
        alertsSoon()
        let reply = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any]
        return reply?["answers"] as? [Any] ?? []
    }

    // MARK: Claude on this Mac

    #if os(macOS)
    /// Claude on this Mac may read and change quests (ClaudeLink.swift).
    private(set) var claudeOn = false
    @ObservationIgnored private var claude: ClaudeLink?

    func setClaude(_ on: Bool) {
        defaults.set(on, forKey: "claude-link")
        claudeOn = on
        claude?.stop()
        claude = on ? ClaudeLink(folder: file.deletingLastPathComponent().appending(path: "claude"), model: self) : nil
    }
    func claudeSnapshot() -> String? { ready ? try? core.raw("claudeSnapshot", []) : nil }
    /// `ops` is the JSON list Claude sent; returns the JSON to send back.
    func claudeApply(_ ops: any Encodable) -> String? {
        guard ready, let raw = try? core.raw("claudeApply", [ops]) else { return nil }
        if let outcome = try? JSONDecoder().decode(Outcome.self, from: Data(raw.utf8)) {
            save()
            refresh()
            if let message = outcome.message { toast = Toast(message: message, undo: outcome.undo) }
            alertsSoon()
            syncLater()
        }
        return raw
    }
    #endif

    // MARK: Apple Calendar

    func setCalendar(_ on: Bool) async {
        if on, !(await appleCalendar.ask()) {
            toast = Toast(message: "Allow Outpost to use Calendars in Settings", undo: false)
            return
        }
        appleCalendar.isOn = on
        calendarOn = on
        if on { await syncNow() }
    }

    private func syncCalendar() {
        guard ready, appleCalendar.isOn, appleCalendar.allowed else { return }
        struct Plan: Decodable { var writes: [AppleCalendar.Write]; var changed: Bool }
        guard let input = try? appleCalendar.read(), let plan: Plan = ask("calendarSync", input) else {
            syncProblem = "Can’t reach Apple Calendar. Trying again."
            return
        }
        let failed = appleCalendar.apply(plan.writes)
        if !failed.isEmpty { let _: Bool? = ask("calendarForget", failed) }
        guard plan.changed || !failed.isEmpty else { return }
        save()
        refresh()
        alertsSoon()
        syncLater()
    }
    private func syncNow(atMost seconds: Double) async {
        let work = Task { await syncNow() }
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await withTaskCancellationHandler { await Self.first(work) } onCancel: {} }
            group.addTask { try? await Task.sleep(for: .seconds(seconds)) }
            await group.next()
            group.cancelAll()
        }
    }
    /// Wait for `work`, but stop waiting (without stopping it) when cancelled.
    private nonisolated static func first(_ work: Task<Void, Never>) async {
        let stream = AsyncStream<Void> { c in Task { await work.value; c.finish() } }
        for await _ in stream {}
    }

    private func syncLater() {
        syncSoon?.cancel()
        syncSoon = Task {
            try? await Task.sleep(for: .milliseconds(800))
            guard !Task.isCancelled else { return }
            await syncNow()
            // on its own, so another edit can't cut off a request half way
            Task { await connector.sync() }
        }
    }

    func signIn() async {
        do {
            guard try await account.signIn() else { return }
            engine.restart()
            await syncNow()
            refresh()
            await updateAlerts()
            if syncProblem == nil { toast = Toast(message: "Signed in. Sync is on", undo: false) }
            await loadInbox()
        } catch { toast = Toast(message: error.localizedDescription, undo: false) }
    }
    func signOut() {
        account.signOut()
        engine.restart()
        syncProblem = nil
        toast = Toast(message: "Signed out. Saving on this device only", undo: false)
    }

    // MARK: email summary

    private func loadInbox() async {
        guard let key = settings.inboxKey else { inboxText = nil; showInbox(); return }
        inboxAt = .now
        if let text = try? await Inbox().load(key: key) { inboxText = text }
        showInbox()
    }
    private func showInbox() {
        inbox = settings.inboxKey == nil ? InboxData() : inboxText.flatMap { ask("inboxView", $0, Inbox.cleared) } ?? InboxData()
    }
    func archive(_ keys: [String]) {
        guard let key = settings.inboxKey, !keys.isEmpty else { return }
        Inbox.remember(keys)
        showInbox()
        toast = Toast(message: keys.count == 1 ? "Email will be archived at the next summary" : "\(keys.count) emails will be archived at the next summary", undo: false)
        Task { try? await Inbox().archive(keys, key: key) }
    }
}

extension AppModel: SyncClient {
    func currentCopy() -> (json: String, savedAt: Double) {
        (ask("dump") ?? "", ask("savedAt") ?? 0)
    }
    func take(_ json: String, first: Bool) throws {
        guard ready else { throw SyncConflict() }
        struct Merged: Decodable { var changed: Bool }
        let merged = try core.call("mergeRemote", json, first, as: Merged.self)
        guard merged.changed else { return }
        save()
        refresh()
        alertsSoon()
    }
    func matches(_ json: String) -> Bool { ask("matches", json) ?? false }
}

enum Haptics {
    @MainActor static func play(_ feel: Outcome.Feel) {
        #if os(iOS)
        switch feel {
        case .done: UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        case .undo: UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case .level: UINotificationFeedbackGenerator().notificationOccurred(.success)
        case .alarm: UINotificationFeedbackGenerator().notificationOccurred(.warning)
        }
        #endif
    }
}
