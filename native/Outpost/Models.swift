import Foundation

// What the shared core returns. See native/core/core.js.

struct Outcome: Decodable {
    var message: String?
    var undo = false
    var feel: Feel?
    var show: String?
    enum Feel: String, Decodable { case done, undo, alarm, level }
}

struct QuestLink: Codable, Hashable { var label: String; var url: String }

struct Quest: Decodable, Identifiable, Hashable {
    var questID: String
    var occ: String?
    var title: String
    var type: String
    var typeName: String
    var area: String
    var date: String?
    var clock: String
    var time: String
    var next: String
    var done: Bool
    var repeats: String
    var place: String
    var placeUrl: String
    var links: [QuestLink]
    var moveTo: String?
    var moveLabel: String

    /// A repeating quest shows up once for each day it is on.
    var id: String { questID + "@" + (occ ?? "") }

    enum CodingKeys: String, CodingKey {
        case questID = "id"
        case occ, title, type, typeName, area, date, clock, time, next, done, repeats, place, placeUrl, links, moveTo, moveLabel
    }
}

struct TodayData: Decodable {
    struct Habit: Decodable, Identifiable { var id: String; var name: String; var done: Bool }
    var day = ""
    var title = ""
    var late: [Quest] = []
    var review: [Quest] = []
    var open: [Quest] = []
    var finished: [Quest] = []
    var undated: [Quest] = []
    var habits: [Habit] = []
    var suggested: [Suggested] = []
}

/// Something on the Suggested list, waiting to be kept or dismissed.
struct Suggested: Decodable, Identifiable {
    var id: String; var title: String; var type: String; var when: String; var notes: String; var link: String?
}

struct CalendarData: Decodable {
    struct Block: Decodable, Identifiable {
        var quest: Quest; var start: Int; var end: Int; var lane: Int; var lanes: Int
        var id: String { quest.id }
    }
    struct Day: Decodable, Identifiable {
        var key: String; var name: String; var number: Int; var label: String
        var isToday: Bool; var inMonth: Bool; var nowMinute: Int?
        var anyTime: [Quest]; var blocks: [Block]; var all: [Quest]
        var id: String { key }
    }
    var title = ""
    var today = ""
    var from = 7
    var to = 21
    var hours: [String] = []
    var days: [Day] = []
    var late: [Quest] = []
    var undated: [Quest] = []
}

struct ProgressData: Decodable {
    struct Happy: Decodable, Identifiable { var day: String; var name: String; var value: Int?; var id: String { day } }
    struct Cell: Decodable, Identifiable { var day: String; var name: String; var label: String; var due: Bool; var done: Bool; var future: Bool; var id: String { day } }
    struct Row: Decodable, Identifiable { var id: String; var title: String; var note: String; var week: [Cell] }
    struct Bonus: Decodable { var title: String; var xp: Int }
    struct Points: Decodable, Identifiable { var name: String; var xp: Int; var scrip: Int; var happy: Int; var threat: Int; var id: String { name } }
    var happiness: Int; var happy: [Happy]; var missCost: Int
    var level: Int; var rank: String; var xpInto: Int; var xpNeed: Int
    var threat: Int; var raidAt: Int; var scrip: Int
    var fortifyCost: Int; var fortifyAmount: Int; var canFortify: Bool
    var bonus: Bonus?
    var habits: [Row]; var repeats: [Row]
    var weekText: String
    var points: [Points]; var pointsNotes: [String]
}

struct SettingsData: Decodable {
    struct Hour: Decodable, Identifiable { var value: Int; var name: String; var id: Int { value } }
    struct Named: Decodable, Identifiable { var id: String; var name: String }
    var theme = "field"
    var haptics = true
    var dayEnd = 4
    var dayEnds: [Hour] = []
    var alertsOn = false
    var alertLead = 10
    var leads: [Hour] = []
    var areas: [Named] = []
    var types: [Named] = []
    var inboxKey: String?
    var untouched = true
}

struct QuestMenu: Decodable {
    struct Move: Decodable, Identifiable { var label: String; var date: String?; var time: String?; var setsTime: Bool; var id: String { label } }
    var canFinish: Bool; var done: Bool; var moves: [Move]; var otherType: String; var otherName: String
}

struct RepeatRule: Codable, Equatable {
    var freq = "week"
    var every = 1
    var days: [Int] = []
    var end: String?
    /// Being set by hand in the form; never saved.
    var custom = false
    enum CodingKeys: String, CodingKey { case freq, every, days, end }
}

struct QuestDraft: Codable, Equatable {
    var title: String
    var type: String
    var region: String?
    var date: String?
    var time: String?
    var notes: String
    var place: String
    var links: String
    var alert: String
    var `repeat`: RepeatRule?
    var again: AgainRule?
}

/// Comes back this long after it was last finished.
struct AgainRule: Codable, Equatable {
    var every = 3
    var unit = "month"
}

struct Suggestion: Decodable {
    var type: String?; var region: String?; var date: String?; var time: String?; var place: String?
    var `repeat`: RepeatRule?
}

struct Preview: Decodable, Identifiable {
    var index: Int; var title: String; var type: String; var region: String?
    var date: String?; var time: String?; var alert: String; var note: String
    var id: Int { index }
}

struct HabitDraft: Codable, Equatable { var name = ""; var perk = "" }

struct HistoryCell: Decodable, Identifiable { var d: String; var s: String; var id: String { d } }

struct PlannedAlert: Decodable, Equatable {
    var key: String; var id: String; var day: String
    var fire: Double; var at: Double
    var title: String; var body: String; var lateBody: String; var repeats: Bool
}

struct Mail: Decodable, Identifiable {
    var key: String; var from: String; var subject: String; var summary: String; var url: String
    var id: String { key }
}
struct InboxData: Decodable { var mails: [Mail] = []; var bulkKeys: [String] = [] }

/// "2026-12-26" and "17:30", as the website stores them, to and from Date.
enum Stamp {
    private static var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = .current
        return c
    }
    static func date(day: String?, time: String? = nil) -> Date? {
        guard let parts = day?.split(separator: "-").compactMap({ Int($0) }), parts.count == 3 else { return nil }
        let clock = time?.split(separator: ":").compactMap { Int($0) } ?? []
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: clock.first ?? 12, minute: clock.count > 1 ? clock[1] : 0))
    }
    static func day(_ date: Date) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }
    static func time(_ date: Date) -> String {
        let c = calendar.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", c.hour!, c.minute!)
    }
    static func weekday(_ day: String?) -> Int {
        calendar.component(.weekday, from: date(day: day) ?? .now) - 1
    }
}

struct UpcomingDay: Decodable, Identifiable {
    var day: String; var title: String; var quests: [Quest]
    var id: String { day }
}

struct ListsData: Decodable {
    struct Named: Decodable, Identifiable, Equatable { var id: String; var name: String }
    struct Entry: Decodable, Identifiable { var id: String; var text: String; var done: Bool }
    var lists: [Named] = []
    var current: String?
    var items: [Entry] = []
    /// What's still to get, one per line.
    var open = ""
}
