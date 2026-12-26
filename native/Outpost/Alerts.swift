import Foundation
import UserNotifications

/// Quest alerts. iOS and macOS deliver them on time with the app closed, because
/// they are handed over ahead of time. The system holds 64 at most, so the
/// soonest ones are kept filled in after every change, sync and background refresh.
@MainActor
final class Alerts: NSObject, UNUserNotificationCenterDelegate {
    enum Permission { case notAsked, denied, allowed }
    enum Action: String { case finish, snooze, tomorrow }

    /// Leaves room for snoozed alerts.
    nonisolated static let limit = 56
    nonisolated static let horizon: TimeInterval = 45 * 86400
    nonisolated static let snooze: TimeInterval = 10 * 60

    var handle: (_ quest: String, _ day: String, _ action: Action?) async -> Void = { _, _, _ in }
    private let center = UNUserNotificationCenter.current()
    private var running: Task<Void, Never>?

    func start() {
        center.delegate = self
        let finish = UNNotificationAction(identifier: Action.finish.rawValue, title: "Mark finished")
        let snooze = UNNotificationAction(identifier: Action.snooze.rawValue, title: "Remind me in 10 minutes")
        let tomorrow = UNNotificationAction(identifier: Action.tomorrow.rawValue, title: "Move to tomorrow")
        center.setNotificationCategories([
            UNNotificationCategory(identifier: "quest", actions: [finish, snooze, tomorrow], intentIdentifiers: []),
            UNNotificationCategory(identifier: "repeating", actions: [finish, snooze], intentIdentifiers: []),
        ])
    }

    func permission() async -> Permission {
        switch await center.notificationSettings().authorizationStatus {
        case .notDetermined: .notAsked
        case .denied: .denied
        default: .allowed
        }
    }

    func ask() async -> Bool { (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false }

    // MARK: planning

    struct Item: Equatable { var alert: PlannedAlert; var when: Date; var body: String }

    /// When each alert should show. One whose lead time has already begun shows at
    /// the quest's own time instead, unless it was already shown (`planned`).
    nonisolated static func plan(_ alerts: [PlannedAlert], planned: [String: Double], now: Date) -> [Item] {
        let t = now.timeIntervalSince1970 * 1000
        return alerts.compactMap { a in
            if a.fire > t { return Item(alert: a, when: Date(timeIntervalSince1970: a.fire / 1000), body: a.body) }
            if a.at > t, !((planned[a.key] ?? .infinity) <= t) { return Item(alert: a, when: Date(timeIntervalSince1970: a.at / 1000), body: a.lateBody) }
            return nil
        }.sorted { $0.when < $1.when }.prefix(limit).map { $0 }
    }

    private static let plannedKey = "alerts-planned"

    /// Bring what the system holds in line with the quests. Runs one at a time.
    func update(_ alerts: [PlannedAlert], isOpen: @escaping @MainActor (_ quest: String, _ day: String) -> Bool) async {
        let before = running
        let task = Task { await before?.value; await self.apply(alerts, isOpen: isOpen) }
        running = task
        await task.value
    }

    private func apply(_ alerts: [PlannedAlert], isOpen: @MainActor (String, String) -> Bool) async {
        let defaults = UserDefaults.standard, now = Date()
        let planned = defaults.dictionary(forKey: Self.plannedKey) as? [String: Double] ?? [:]
        let items = Self.plan(alerts, planned: planned, now: now)
        let wanted = Dictionary(items.map { ("q:" + $0.alert.key, $0) }, uniquingKeysWith: { a, _ in a })

        var held: [String: String] = [:], stale: [String] = []
        for request in await center.pendingNotificationRequests() {
            let info = request.content.userInfo
            if request.identifier.hasPrefix("s:") {
                if let quest = info["quest"] as? String, let day = info["day"] as? String, !isOpen(quest, day) { stale.append(request.identifier) }
            } else if wanted[request.identifier] == nil {
                stale.append(request.identifier)
            } else {
                held[request.identifier] = info["mark"] as? String
            }
        }
        center.removePendingNotificationRequests(withIdentifiers: stale)

        for (id, item) in wanted where held[id] != mark(item) {
            let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: item.when)
            try? await center.add(UNNotificationRequest(identifier: id, content: content(item), trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)))
        }

        // Alerts already on screen for quests finished since then.
        let shown = await center.deliveredNotifications().filter { note in
            let info = note.request.content.userInfo
            guard let quest = info["quest"] as? String, let day = info["day"] as? String else { return false }
            return !isOpen(quest, day)
        }
        center.removeDeliveredNotifications(withIdentifiers: shown.map(\.request.identifier))

        let old = now.addingTimeInterval(-3 * 86400).timeIntervalSince1970 * 1000, t = now.timeIntervalSince1970 * 1000
        var record = planned.filter { $0.value > old && $0.value <= t }
        for item in items { record[item.alert.key] = item.when.timeIntervalSince1970 * 1000 }
        defaults.set(record, forKey: Self.plannedKey)
    }

    private func mark(_ item: Item) -> String { "\(Int(item.when.timeIntervalSince1970))|\(item.alert.title)|\(item.body)|\(item.alert.repeats)" }

    private func content(_ item: Item) -> UNNotificationContent {
        let c = UNMutableNotificationContent()
        c.title = item.alert.title
        c.body = item.body
        c.sound = .default
        c.categoryIdentifier = item.alert.repeats ? "repeating" : "quest"
        c.threadIdentifier = item.alert.id
        c.userInfo = ["quest": item.alert.id, "day": item.alert.day, "mark": mark(item)]
        return c
    }

    // MARK: answers

    // The completion handler forms, not the async ones: after an async method the
    // system's handler runs on a background thread, and UIKit stops the app there.

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let request = response.notification.request, chosen = response.actionIdentifier
        Task { @MainActor in
            await self.answer(request, chosen)
            done()
        }
    }

    private func answer(_ request: UNNotificationRequest, _ chosen: String) async {
        let info = request.content.userInfo
        guard let quest = info["quest"] as? String, let day = info["day"] as? String else { return }
        let action = Action(rawValue: chosen)
        if action == .snooze {
            let again = UNNotificationRequest(identifier: "s:\(quest)@\(day)", content: request.content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: Self.snooze, repeats: false))
            try? await center.add(again)
            return
        }
        guard action != nil || chosen == UNNotificationDefaultActionIdentifier else { return }
        await handle(quest, day, action)
    }
}
