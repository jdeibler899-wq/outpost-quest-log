import EventKit
import SwiftUI

/// Reads and writes Apple Calendar. What should change is decided by the shared
/// core (native/core/applecal.js); this only carries it out.
///
/// Quests go to their own calendars, because Calendar colours by calendar:
/// "Main quests" red, "Side quests" blue, and "Outpost" for events and reminders.
/// Each event Outpost makes carries its quest's id in the event's link.
@MainActor
final class AppleCalendar {
    struct Event: Codable {
        var ref: String
        var own: String?
        var cal: String
        var title: String
        var date: String
        var time: String?
        var dur: Int?
        var days: Int?
        var notes: String
        var place: String
    }
    struct Repeat: Decodable { var freq: String; var every: Int?; var days: [Int]?; var end: String? }
    struct Planned: Decodable {
        var cal: String
        var title: String
        var date: String
        var time: String?
        var dur: Int?
        var days: Int?
        var notes: String
        var place: String
        var `repeat`: Repeat?
    }
    struct Write: Decodable { var op: String; var own: String?; var ref: String?; var event: Planned? }
    struct Input: Encodable { var events: [Event]; var seen: [String]; var calendars: [String] }

    private static let link = "outpost://quest/"
    private static let names = ["main": "Main quests", "side": "Side quests", "other": "Outpost"]
    private let store = EKEventStore()
    private let defaults: UserDefaults
    private var calendars: [String: EKCalendar] = [:]
    private var found: [String: EKEvent] = [:]

    init(defaults: UserDefaults) { self.defaults = defaults }

    /// On for this device. The events themselves reach the others through iCloud.
    var isOn: Bool {
        get { defaults.bool(forKey: "apple-calendar") }
        set { defaults.set(newValue, forKey: "apple-calendar") }
    }
    var allowed: Bool { EKEventStore.authorizationStatus(for: .event) == .fullAccess }
    func ask() async -> Bool { (try? await store.requestFullAccessToEvents()) == true }

    private var seen: Set<String> {
        get { Set(defaults.stringArray(forKey: "apple-calendar-seen") ?? []) }
        set { defaults.set(newValue.sorted(), forKey: "apple-calendar-seen") }
    }

    /// What is in the calendars now, from a month back to four months ahead.
    func read() throws -> Input {
        try prepare()
        let today = Calendar.current.startOfDay(for: .now)
        let from = Calendar.current.date(byAdding: .day, value: -31, to: today)!
        let to = Calendar.current.date(byAdding: .day, value: 122, to: today)!
        let kinds = Dictionary(calendars.map { ($0.value.calendarIdentifier, $0.key) }, uniquingKeysWith: { a, _ in a })
        found = [:]
        var events: [Event] = []
        // every calendar is looked in, so a quest's event moved to another one isn't taken for removed
        for event in store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: nil)) {
            let own = event.url.map(\.absoluteString).flatMap { $0.hasPrefix(Self.link) ? String($0.dropFirst(Self.link.count)) : nil }
            guard let cal = kinds[event.calendar.calendarIdentifier] ?? (own == nil ? nil : "moved"),
                  let external = event.calendarItemExternalIdentifier else { continue }
            // each day of someone else's repeating event is its own thing
            let ref = own == nil && event.hasRecurrenceRules ? "\(external)@\(Self.day(event.startDate))" : external
            if found[ref] != nil { continue }
            found[ref] = event
            let time = event.isAllDay ? nil : Self.clock(event.startDate)
            let span = Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: event.startDate), to: Calendar.current.startOfDay(for: event.endDate)).day ?? 0
            events.append(Event(ref: ref, own: own, cal: cal, title: event.title ?? "", date: Self.day(event.startDate), time: time,
                                dur: time == nil ? nil : max(5, Int(event.endDate.timeIntervalSince(event.startDate) / 60)),
                                days: time == nil ? span + 1 : nil, notes: event.notes ?? "", place: event.location ?? ""))
        }
        var known = seen
        for e in events { known.insert(e.own ?? e.ref) }
        seen = known
        return Input(events: events, seen: Array(known), calendars: Array(calendars.keys))
    }

    /// Returns the quests whose events couldn't be written.
    func apply(_ writes: [Write]) -> [String] {
        var failed: [String] = []
        for write in writes {
            do {
                let old = write.ref.flatMap { found[$0] }
                if write.op == "delete" {
                    if let old { try store.remove(old, span: old.hasRecurrenceRules ? .futureEvents : .thisEvent) }
                    continue
                }
                guard let plan = write.event, let start = Self.date(plan.date, plan.time) else { continue }
                let event = old ?? EKEvent(eventStore: store)
                if old == nil {
                    guard let calendar = calendars[plan.cal], let id = write.own else { continue }
                    event.calendar = calendar
                    event.url = URL(string: Self.link + id)
                } else if plan.cal != "default", let calendar = calendars[plan.cal] {
                    event.calendar = calendar
                }
                event.title = plan.title
                event.notes = plan.notes.isEmpty ? nil : plan.notes
                event.location = plan.place.isEmpty ? nil : plan.place
                // a repeating quest keeps its first day; only the series' words change later
                if old == nil || plan.repeat == nil {
                    event.isAllDay = plan.time == nil
                    event.startDate = start
                    event.endDate = plan.time == nil
                        ? Calendar.current.date(byAdding: .day, value: (plan.days ?? 1) - 1, to: start)!
                        : start.addingTimeInterval(Double(plan.dur ?? 15) * 60)
                }
                if old == nil, let rule = plan.repeat.flatMap(Self.rule) { event.addRecurrenceRule(rule) }
                try store.save(event, span: event.hasRecurrenceRules && write.own != nil ? .futureEvents : .thisEvent)
                if let id = write.own { seen.insert(id) }
            } catch {
                if let id = write.own { failed.append(id) }
            }
        }
        return failed
    }

    private func prepare() throws {
        let all = store.calendars(for: .event)
        let fallback = store.defaultCalendarForNewEvents
        // iCloud first, so every device sees the same calendars
        let source = all.first { $0.source.sourceType == .calDAV && $0.source.title == "iCloud" }?.source
            ?? fallback?.source
        calendars = [:]
        for (kind, name) in Self.names {
            if let calendar = all.first(where: { $0.title == name && $0.allowsContentModifications }) {
                calendars[kind] = calendar
            } else if let source {
                let calendar = EKCalendar(for: .event, eventStore: store)
                calendar.title = name
                calendar.source = source
                if kind == "main" { calendar.cgColor = Color.red.resolve(in: .init()).cgColor }
                if kind == "side" { calendar.cgColor = Color.blue.resolve(in: .init()).cgColor }
                try store.saveCalendar(calendar, commit: true)
                calendars[kind] = calendar
            }
        }
        // a calendar that was removed took its events with it: that isn't removing the quests
        let ids = calendars.mapValues(\.calendarIdentifier)
        let before = defaults.dictionary(forKey: "apple-calendar-ids") as? [String: String] ?? [:]
        if before.contains(where: { ids[$0.key] != $0.value }) { seen = [] }
        defaults.set(ids, forKey: "apple-calendar-ids")
        if let fallback, !calendars.values.contains(where: { $0.calendarIdentifier == fallback.calendarIdentifier }) {
            calendars["default"] = fallback
        }
    }

    private static func parts(_ d: Date) -> DateComponents { Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: d) }
    private static func day(_ d: Date) -> String { let p = parts(d); return String(format: "%04d-%02d-%02d", p.year!, p.month!, p.day!) }
    private static func clock(_ d: Date) -> String { let p = parts(d); return String(format: "%02d:%02d", p.hour!, p.minute!) }
    private static func date(_ day: String, _ time: String?) -> Date? {
        let d = day.split(separator: "-").compactMap { Int($0) }, t = (time ?? "").split(separator: ":").compactMap { Int($0) }
        guard d.count == 3 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .current
        return calendar.date(from: DateComponents(year: d[0], month: d[1], day: d[2], hour: t.first ?? 0, minute: t.count > 1 ? t[1] : 0))
    }
    private static func rule(_ r: Repeat) -> EKRecurrenceRule? {
        let often: [String: EKRecurrenceFrequency] = ["day": .daily, "week": .weekly, "month": .monthly, "year": .yearly]
        guard let frequency = often[r.freq] else { return nil }
        let days = r.freq == "week" ? r.days?.compactMap { EKWeekday(rawValue: $0 + 1).map { EKRecurrenceDayOfWeek($0) } } : nil
        let end = r.end.flatMap { date($0, "23:59") }.map { EKRecurrenceEnd(end: $0) }
        return EKRecurrenceRule(recurrenceWith: frequency, interval: r.every ?? 1, daysOfTheWeek: days, daysOfTheMonth: nil,
                                monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: nil, end: end)
    }
}
