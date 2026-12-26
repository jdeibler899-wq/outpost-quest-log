import SwiftUI

/// Everything after today, a day at a time.
struct UpcomingPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    @State private var all = false

    var body: some View {
        let days = model.upcoming(), long = days.count > 11
        VStack(alignment: .leading, spacing: wide ? 32 : 24) {
            AddButton(date: Stamp.date(day: model.today.day).flatMap { Calendar.current.date(byAdding: .day, value: 1, to: $0) }.map(Stamp.day))
            if days.isEmpty { Text("Nothing coming up").foregroundStyle(theme.muted) }
            ForEach(long && !all ? Array(days.prefix(10)) : days) { day in
                VStack(alignment: .leading, spacing: 0) {
                    SectionTitle(day.title)
                    QuestList(quests: day.quests)
                }
            }
            if long { Button(all ? "Show less" : "Show more") { all.toggle() }.buttonStyle(.soft) }
        }
    }
}

/// "Add quest", across the whole width on a phone.
struct AddButton: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    var date: String? = nil

    var body: some View {
        if wide {
            Button("Add quest") { model.newQuest(date: date) }.buttonStyle(.primary)
        } else {
            Button { model.newQuest(date: date) } label: {
                Text("Add quest").font(.medium()).foregroundStyle(theme.onAccent)
                    .frame(maxWidth: .infinity, minHeight: 48)
                    .background(theme.accent, in: .rect(cornerRadius: 8)).contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
    }
}
