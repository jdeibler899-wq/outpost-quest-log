import SwiftUI

struct TodayPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    @State private var showFinished = false
    @State private var allMail = false
    @State private var allSuggested = false

    var body: some View {
        let today = model.today
        VStack(alignment: .leading, spacing: wide ? 32 : 24) {
            // on a phone a quest is added in its own window
            if wide { AddBox() } else { AddButton() }
            if !today.late.isEmpty { section("Late", today.late, cap: 5) }
            if !today.review.isEmpty { section("Needs a type", today.review, cap: 3) }
            VStack(alignment: .leading, spacing: 0) {
                SectionTitle("Today") {
                    if !today.finished.isEmpty { Button(showFinished ? "Hide finished" : "Show finished") { showFinished.toggle() }.buttonStyle(.soft) }
                }
                let shown = (showFinished ? today.finished : []) + today.open
                if shown.isEmpty {
                    Text(today.finished.isEmpty ? "Nothing planned today" : "Nothing left today").foregroundStyle(theme.muted).padding(.vertical, 12)
                } else { QuestList(quests: shown) }
            }
            if !today.habits.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    SectionTitle("Habits")
                    Flow { ForEach(today.habits) { HabitChip(habit: $0, day: today.day) } }
                }
            }
            suggested
            mail
            if !today.undated.isEmpty { section("No date", today.undated, cap: 6) }
        }
    }

    private func section(_ title: String, _ list: [Quest], cap: Int) -> some View {
        VStack(alignment: .leading, spacing: 0) { SectionTitle(title); QuestList(quests: list, cap: cap) }
    }

    @ViewBuilder private var suggested: some View {
        let list = model.today.suggested, long = list.count > 5
        if !list.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                SectionTitle("Suggested")
                ForEach(Array((long && !allSuggested ? Array(list.prefix(4)) : list).enumerated()), id: \.element.id) { i, s in
                    if i > 0 { Rule() }
                    mailRow {
                        VStack(alignment: .leading, spacing: 2) {
                            Flow(spacing: 12, lineSpacing: 0) { Text(s.title).font(.medium()).foregroundStyle(theme.ink); if !s.when.isEmpty { Text(s.when).foregroundStyle(theme.muted) } }
                            if !s.notes.isEmpty { Text(s.notes).foregroundStyle(theme.muted).lineLimit(2) }
                        }
                    } actions: {
                        Button(s.type == "reminder" ? "Add reminder" : s.type == "event" ? "Add event" : "Add quest") { model.keepSuggestion(s.id) }.buttonStyle(.soft)
                        Button("Dismiss") { model.dismissSuggestion(s.id) }.buttonStyle(.soft)
                        if let link = s.link, let url = URL(string: link) { Link(url.host() == "mail.google.com" ? "Open email" : "Open link", destination: url).buttonStyle(.soft) }
                    }
                }
                if long { Button(allSuggested ? "Show less" : "Show more") { allSuggested.toggle() }.buttonStyle(.soft).padding(.top, 8) }
            }
        }
    }

    @ViewBuilder private var mail: some View {
        let inbox = model.inbox, long = inbox.mails.count > 5
        if !inbox.mails.isEmpty || !inbox.bulkKeys.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                SectionTitle("Email") {
                    if inbox.mails.count > 1 { Button("Archive all") { model.archive(inbox.mails.map(\.key) + inbox.bulkKeys) }.buttonStyle(.soft) }
                }
                ForEach(Array((long && !allMail ? Array(inbox.mails.prefix(4)) : inbox.mails).enumerated()), id: \.element.id) { i, m in
                    if i > 0 { Rule() }
                    mailRow {
                        VStack(alignment: .leading, spacing: 2) {
                            Flow(spacing: 12, lineSpacing: 0) { Text(m.subject).font(.medium()).foregroundStyle(theme.ink); Text(m.from).foregroundStyle(theme.muted) }
                            if !m.summary.isEmpty { Text(m.summary).foregroundStyle(theme.muted) }
                        }
                    } actions: {
                        if let url = URL(string: m.url), url.scheme == "https" { Link("Reply", destination: url).buttonStyle(.soft) }
                        Button("Archive") { model.archive([m.key]) }.buttonStyle(.soft)
                    }
                }
                if long { Button(allMail ? "Show less" : "Show more") { allMail.toggle() }.buttonStyle(.soft).padding(.top, 8) }
                if !inbox.bulkKeys.isEmpty {
                    if !inbox.mails.isEmpty { Rule() }
                    mailRow { Text("\(inbox.bulkKeys.count) promotions and updates").foregroundStyle(theme.ink) } actions: {
                        Button("Archive promotions") { model.archive(inbox.bulkKeys) }.buttonStyle(.soft)
                    }
                }
            }
        }
    }
    private func mailRow(@ViewBuilder _ text: () -> some View, @ViewBuilder actions: () -> some View) -> some View {
        let layout = wide ? AnyLayout(HStackLayout(spacing: 24)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
        return layout { text().frame(maxWidth: .infinity, alignment: .leading); HStack(spacing: 8) { actions() } }
            .padding(.vertical, 12).frame(minHeight: 72)
    }
}

private struct HabitChip: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var hover = false
    let habit: TodayData.Habit
    let day: String
    var body: some View {
        Button { model.tickHabit(habit.id, day) } label: {
            HStack(spacing: 10) {
                CheckSquare(done: habit.done, empty: theme.muted)
                Text(habit.name).font(.medium()).foregroundStyle(theme.ink)
            }
            .padding(.leading, 12).padding(.trailing, 16).frame(minHeight: 44)
            .background(hover ? theme.softHigh : theme.soft, in: .rect(cornerRadius: 8)).contentShape(.rect)
        }
        .buttonStyle(.plain).onHover { hover = $0 }
        .accessibilityAddTraits(habit.done ? .isSelected : [])
    }
}

/// Type a quest in plain words. What it was sorted into shows below, and a
/// change made there sticks while typing goes on.
struct AddBox: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    @State private var text = ""
    @State private var fixes: [[String: String?]] = []
    @FocusState private var focused: Bool

    var body: some View {
        let items = text.isEmpty ? [] : model.preview(text, fixes)
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                TextField("Add a quest", text: $text, prompt: Text("Dinner with Sam today 7").foregroundStyle(theme.muted))
                    .textFieldStyle(.plain).font(.text(wide ? 17 : 16)).focused($focused).focusEffectDisabled().submitLabel(.done).onSubmit(add)
                    .field(focused: focused, height: 48).onTapGesture { focused = true }
                Button("Add quest", action: add).buttonStyle(OutpostButton(kind: .primary, height: 48)).fixedSize()
            }
            if !items.isEmpty { VStack(alignment: .leading, spacing: 8) { ForEach(items) { preview($0, only: items.count == 1) } } }
        }
        .onChange(of: model.addFocus) { focused = true }
        #if os(macOS)
        // a Mac window puts the cursor in its first field; wait to be clicked instead
        .task { try? await Task.sleep(for: .milliseconds(50)); if text.isEmpty { focused = false } }
        #endif
    }

    @ViewBuilder private func preview(_ item: Preview, only: Bool) -> some View {
        let title = Text(item.title).font(.semibold()).foregroundStyle(theme.ink)
        let type = Select(name: "Type", options: model.settings.types.map { .init(id: $0.id, name: $0.name) }, value: fix(item, "type", item.type), height: 40)
        let area = Select(name: "Area", options: [.init(id: "", name: "No area")] + model.settings.areas.map { .init(id: $0.id, name: $0.name) }, value: fix(item, "region", item.region ?? ""), height: 40)
        let day = WhenBox(name: "Day", kind: .day, value: fix(item, "date", item.date), start: model.today.day, height: 40)
        let time = WhenBox(name: "Time", kind: .time, value: fix(item, "time", item.time), height: 40)
        let note = Text(item.note).foregroundStyle(theme.ink)
        let alert = Select(name: "Alert", options: AlertChoices.options(model.settings, item.alert), value: fix(item, "alert", item.alert), height: 40)
            .help("Alert")
            .onChange(of: item.alert) { _, new in Task { _ = await model.alertPicked(new, timed: item.time != nil) } }
        let more = Button("More options") { model.newQuest(from: text, fixes); clear() }.buttonStyle(.soft)
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                title.frame(maxWidth: .infinity, alignment: .leading)
                type.frame(width: 140); area.frame(width: 124); day.frame(width: 164); time.frame(width: 136)
            }
            HStack(spacing: 8) {
                alert.frame(width: 200)
                if !item.note.isEmpty { note }
                if only { more }
            }
        }
    }

    private func fix(_ item: Preview, _ key: String, _ value: String) -> Binding<String> {
        Binding(get: { value }, set: { set(item, key, $0.isEmpty ? nil : $0) })
    }
    private func fix(_ item: Preview, _ key: String, _ value: String?) -> Binding<String?> {
        Binding(get: { value }, set: { set(item, key, $0) })
    }
    private func set(_ item: Preview, _ key: String, _ value: String?) {
        while fixes.count <= item.index { fixes.append([:]) }
        fixes[item.index].updateValue(value, forKey: key)
    }
    private func add() {
        guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { focused = true; return }
        model.add(text, fixes)
        clear()
    }
    private func clear() { text = ""; fixes = [] }
}
