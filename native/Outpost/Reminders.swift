import EventKit

/// Puts a list's items into the Reminders app, in a list of the same name.
/// Items already waiting there are left alone, so sending twice adds nothing.
enum RemindersExport {
    enum Problem: LocalizedError {
        case denied, noAccount
        var errorDescription: String? {
            switch self {
            case .denied: "Allow Outpost to use Reminders in Settings"
            case .noAccount: "Set up Reminders first, then try again"
            }
        }
    }

    static func add(_ items: [String], to name: String) async throws -> Int {
        let store = EKEventStore()
        guard try await store.requestFullAccessToReminders() else { throw Problem.denied }
        let list: EKCalendar
        if let found = store.calendars(for: .reminder).first(where: { $0.title == name && $0.allowsContentModifications }) {
            list = found
        } else {
            guard let source = store.defaultCalendarForNewReminders()?.source else { throw Problem.noAccount }
            list = EKCalendar(for: .reminder, eventStore: store)
            list.title = name
            list.source = source
            try store.saveCalendar(list, commit: true)
        }
        let waiting = await open(in: list, store)
        let new = items.filter { !waiting.contains($0) }
        for text in new {
            let reminder = EKReminder(eventStore: store)
            reminder.title = text
            reminder.calendar = list
            try store.save(reminder, commit: false)
        }
        try store.commit()
        return new.count
    }

    private static func open(in list: EKCalendar, _ store: EKEventStore) async -> Set<String> {
        let predicate = store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: [list])
        return await withCheckedContinuation { done in
            store.fetchReminders(matching: predicate) { @Sendable found in done.resume(returning: Set((found ?? []).compactMap(\.title))) }
        }
    }
}
