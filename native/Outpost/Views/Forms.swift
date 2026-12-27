import SwiftUI

/// One form for new and saved quests. On Today it sits in the quest's own row;
/// everywhere else it is in a dialog.
struct QuestForm: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    let id: String?
    let occ: String?
    let was: QuestDraft
    let dialog: Bool
    let close: () -> Void
    @State private var draft: QuestDraft
    /// Fields changed by hand: the title no longer fills these in.
    @State private var touched: Set<String> = []
    @State private var more: Bool
    @State private var settled = false
    @State private var alertProblem: String?

    init(id: String?, occ: String?, was: QuestDraft, dialog: Bool, close: @escaping () -> Void) {
        self.id = id; self.occ = occ; self.was = was; self.dialog = dialog; self.close = close
        _draft = State(initialValue: was)
        _more = State(initialValue: !(was.place + was.notes + was.links).isEmpty)
    }

    var body: some View {
        let s = model.settings
        let history = dialog && model.page == .progress && id != nil && was.repeat != nil
        VStack(alignment: .leading, spacing: 16) {
            if dialog { Text(id == nil ? "Add quest" : "Edit quest").font(.heading(20)).accessibilityAddTraits(.isHeader) }
            Labeled("Title") { TextBox(name: "Title", text: $draft.title, focus: 1, submit: save).onChange(of: draft.title) { fill() } }
            FieldGrid {
                Labeled("Type") {
                    Select(name: "Type", options: s.types.map { .init(id: $0.id, name: $0.name) } + (was.type == "review" ? [.init(id: "review", name: "Needs review")] : []), value: set(\.type, "type"))
                }
                Labeled("Area") { Select(name: "Area", options: [.init(id: String?.none, name: "No area")] + s.areas.map { .init(id: $0.id, name: $0.name) }, value: set(\.region, "region")) }
                Labeled(draft.repeat == nil ? "Day" : "Starts") {
                    WhenBox(name: "Day", kind: .day, value: Binding(get: { draft.date }, set: { touched.insert("date"); draft.date = $0; if $0 == nil { draft.time = nil; draft.repeat = nil; draft.again = nil } }), start: model.today.day)
                }
                Labeled("Time") {
                    WhenBox(name: "Time", kind: .time, value: Binding(get: { draft.time }, set: { touched.insert("time"); draft.time = $0; if $0 != nil, draft.date == nil { draft.date = model.today.day } }))
                }
                Labeled("Repeat") { RepeatSelect(rule: rule, again: again, start: draft.date) }
                Labeled("Alert") { Select(name: "Alert", options: AlertChoices.options(s, draft.alert), value: $draft.alert) }
            }
            .onChange(of: draft.alert) { checkAlert() }
            .onChange(of: draft.time) { if alertProblem != nil { checkAlert() } }
            if let alertProblem { Text(alertProblem).foregroundStyle(theme.main) }
            RepeatDetails(rule: rule, again: again, start: draft.date)
            VStack(alignment: .leading, spacing: 12) {
                Button { more.toggle() } label: {
                    HStack(spacing: 6) { Image(systemName: "arrowtriangle.right.fill").font(.system(size: 9)).rotationEffect(.degrees(more ? 90 : 0)); Text("More options").font(.medium()) }.contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityValue(more ? "Open" : "Closed")
                if more {
                    FieldGrid {
                        Labeled("Place") { TextBox(name: "Place", text: $draft.place, hint: "Name or Apple Maps link") }
                    }
                    Labeled("Notes") { TextArea(name: "Notes", text: $draft.notes) }
                    Labeled("Links, one per line") {
                        TextArea(name: "Links, one per line", text: $draft.links, hint: "https://", lines: 2).autocorrectionDisabled()
                            #if os(iOS)
                            .textInputAutocapitalization(.never).keyboardType(.URL)
                            #endif
                    }
                    Flow { link("Claude", "https://claude.ai/new"); link("Notion", "https://www.notion.so/") }
                }
            }
            if history, let id { Labeled("Last 16 weeks") { HistoryGrid(cells: model.history("quest", id)) } }
            FormButtons(save: id == nil ? "Add quest" : "Save quest", ready: !blank, onSave: save, onCancel: { settled = true; close() }) {
                if dialog, !history, let id, let menu = model.menu(id, occ), menu.canFinish {
                    Button(menu.done ? "Mark not finished" : "Mark finished") { settled = true; if draft != was, !blank { model.save(id, draft, was: was) }; model.finish(id, occ); close() }.buttonStyle(.soft)
                }
            } delete: {
                if let id { Button("Delete quest") { settled = true; close(); model.delete(id) }.buttonStyle(.danger) }
            }
        }
        .interactiveDismissDisabled(dialog && draft != was)
        // leaving the page, or opening another quest, keeps what was typed
        .onDisappear { if !dialog, !settled, let id, draft != was, !blank { model.save(id, draft, was: was) } }
    }

    private var blank: Bool { draft.title.trimmingCharacters(in: .whitespaces).isEmpty }
    private func checkAlert() {
        Task { alertProblem = await model.alertPicked(draft.alert, timed: draft.time != nil) }
    }
    private var rule: Binding<RepeatRule?> {
        Binding(get: { draft.repeat }, set: { touched.insert("repeat"); draft.repeat = $0; if $0 != nil, draft.date == nil { draft.date = model.today.day } })
    }
    private var again: Binding<AgainRule?> {
        Binding(get: { draft.again }, set: { touched.insert("repeat"); draft.again = $0; if $0 != nil, draft.date == nil { draft.date = model.today.day } })
    }
    private func link(_ name: String, _ url: String) -> some View {
        Button("Add \(name) link") {
            let text = draft.links.trimmingCharacters(in: .whitespacesAndNewlines)
            draft.links = (text.isEmpty ? "" : text + "\n") + "\(name) | \(url)"
        }
        .buttonStyle(.soft)
    }
    private func save() {
        guard !blank else { return }
        settled = true
        if let id { model.save(id, draft, was: was) } else { model.add(draft) }
        close()
    }
    private func set<T>(_ path: WritableKeyPath<QuestDraft, T>, _ name: String) -> Binding<T> {
        Binding(get: { draft[keyPath: path] }, set: { draft[keyPath: path] = $0; touched.insert(name) })
    }
    /// Day, time and repeat follow the title as it is typed; for a new quest, type and area too.
    private func fill() {
        guard draft.title != was.title, let s = model.suggest(draft.title) else { return }
        if let d = s.date, !touched.contains("date") { draft.date = d }
        if let t = s.time, draft.date != nil, !touched.contains("time") { draft.time = t }
        if let r = s.repeat, !touched.contains("repeat") { draft.repeat = r; if draft.date == nil { draft.date = model.today.day } }
        if id == nil {
            if let t = s.type, !touched.contains("type") { draft.type = t }
            if let r = s.region, !touched.contains("region") { draft.region = r }
        }
        if let p = s.place, draft.place.isEmpty { draft.place = p }
    }
}

/// The alert menu for one quest. An empty value follows the setting, which may be off.
enum AlertChoices {
    static func options(_ s: SettingsData, _ current: String) -> [Option<String>] {
        let usual = (s.leads.first { $0.value == s.alertLead }?.name ?? "").lowercased()
        let first: [Option<String>] = s.alertsOn
            ? [.init(id: "", name: "Usual, \(usual)"), .init(id: "none", name: "No alert")]
            : [.init(id: current == "none" ? "none" : "", name: "No alert")]
        return first + s.leads.map { .init(id: String($0.value), name: $0.name) }
    }
}

/// Fields side by side: as many as fit on a wide window, two on a phone.
struct FieldGrid<Content: View>: View {
    @Environment(\.wide) private var wide
    @ViewBuilder let content: Content
    var body: some View {
        LazyVGrid(columns: wide ? [GridItem(.adaptive(minimum: 160), spacing: 14)] : Array(repeating: GridItem(.flexible(), spacing: 14), count: 2), spacing: 14) { content }
    }
}

struct FormButtons<Extra: View, Delete: View>: View {
    @Environment(\.wide) private var wide
    let save: String
    let ready: Bool
    let onSave: () -> Void
    let onCancel: () -> Void
    @ViewBuilder let extra: Extra
    @ViewBuilder let delete: Delete
    var body: some View {
        let first = Group {
            Button(save, action: onSave).buttonStyle(.primary).disabled(!ready).keyboardShortcut(.return, modifiers: .command)
            Button("Cancel", action: onCancel).buttonStyle(.soft).keyboardShortcut(.cancelAction)
            extra
        }
        if wide { HStack(spacing: 8) { first; Spacer(minLength: 0); delete } } else { Flow { first; delete } }
    }
}

private enum Repeats {
    static let presets: [(id: String, name: String, rule: RepeatRule?)] = [
        ("none", "Never", nil), ("day", "Every day", RepeatRule(freq: "day")),
        ("weekdays", "Weekdays", RepeatRule(freq: "week", days: [1, 2, 3, 4, 5])),
        ("week", "Every week", RepeatRule(freq: "week")), ("week2", "Every other week", RepeatRule(freq: "week", every: 2)),
        ("month", "Every month", RepeatRule(freq: "month")), ("year", "Every year", RepeatRule(freq: "year")),
    ]
    static func choice(_ rule: RepeatRule?, _ start: String?) -> String {
        guard let rule else { return "none" }
        if rule.custom || rule.end != nil { return "custom" }
        let day = Stamp.weekday(start)
        return presets.first { p in
            guard let r = p.rule, r.freq == rule.freq, r.every == rule.every else { return false }
            return r.freq != "week" || (r.days.isEmpty ? rule.days.isEmpty || rule.days == [day] : rule.days == r.days)
        }?.id ?? "custom"
    }
}

struct RepeatSelect: View {
    @Binding var rule: RepeatRule?
    @Binding var again: AgainRule?
    let start: String?
    var body: some View {
        Select(name: "Repeat", options: Repeats.presets.map { .init(id: $0.id, name: $0.name) } + [.init(id: "custom", name: "Custom"), .init(id: "after", name: "After finishing")],
               value: Binding(get: { again == nil ? Repeats.choice(rule, start) : "after" }, set: pick))
            // "Every week" follows the start day
            .onChange(of: start) { old, new in if let r = rule, r.freq == "week", r.days == [Stamp.weekday(old)] { rule?.days = [Stamp.weekday(new)] } }
    }
    private func pick(_ id: String) {
        let day = Stamp.weekday(start)
        if id == "after" { rule = nil; again = again ?? AgainRule(); return }
        again = nil
        if id == "custom" { var r = rule ?? RepeatRule(freq: "week", days: [day]); r.custom = true; rule = r; return }
        var r = Repeats.presets.first { $0.id == id }?.rule
        if r?.freq == "week", r?.days.isEmpty == true { r?.days = [day] }
        rule = r
    }
}

/// Shown when the repeat is Custom.
struct RepeatDetails: View {
    @Environment(\.theme) private var theme
    @Binding var rule: RepeatRule?
    @Binding var again: AgainRule?
    let start: String?
    var body: some View {
        if let a = again {
            Labeled("Again after") {
                HStack(spacing: 8) {
                    TextBox(name: "Again after", text: Binding(get: { String(a.every) }, set: { if let n = Int($0) { again?.every = min(999, max(1, n)) } })).frame(width: 60)
                    Select(name: "Unit", options: ["day", "week", "month", "year"].map { .init(id: $0, name: $0 + "s") }, value: Binding(get: { a.unit }, set: { again?.unit = $0 })).frame(width: 140)
                }
            }
        }
        if let r = rule, Repeats.choice(r, start) == "custom" {
            FieldGrid {
                Labeled("Repeat every") {
                    HStack(spacing: 8) {
                        TextBox(name: "Repeat every", text: Binding(get: { String(r.every) }, set: { if let n = Int($0) { rule?.every = min(99, max(1, n)) } })).frame(width: 60)
                        Select(name: "Unit", options: ["day", "week", "month", "year"].map { .init(id: $0, name: $0 + "s") }, value: Binding(get: { r.freq }, set: { rule?.freq = $0; rule?.days = $0 == "week" ? [Stamp.weekday(start)] : []; rule?.custom = true }))
                    }
                }
                Labeled("Until") { WhenBox(name: "Until", kind: .day, value: Binding(get: { r.end }, set: { rule?.end = $0; rule?.custom = true }), start: start) }
            }
            if r.freq == "week" {
                Labeled("On") {
                    HStack(spacing: 4) {
                        ForEach([1, 2, 3, 4, 5, 6, 0], id: \.self) { d in
                            let on = r.days.contains(d)
                            Button { toggle(d) } label: {
                                Text(Calendar.current.veryShortWeekdaySymbols[d]).frame(maxWidth: .infinity, minHeight: 44)
                                    .foregroundStyle(on ? theme.background : theme.ink)
                                    .background(on ? theme.ink : theme.soft, in: .rect(cornerRadius: 8)).contentShape(.rect)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(Calendar.current.weekdaySymbols[d]).accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                    .frame(maxWidth: 420)
                }
            }
        }
    }
    private func toggle(_ d: Int) {
        guard var days = rule?.days else { return }
        if let i = days.firstIndex(of: d) { if days.count > 1 { days.remove(at: i) } } else { days.append(d) }
        rule?.days = days.sorted()
        rule?.custom = true
    }
}

/// The last 16 weeks, a column for each week.
struct HistoryGrid: View {
    @Environment(\.theme) private var theme
    let cells: [HistoryCell]
    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<cells.count / 7, id: \.self) { week in
                VStack(spacing: 3) {
                    ForEach(cells[week * 7..<week * 7 + 7]) { c in
                        RoundedRectangle(cornerRadius: 2).fill(c.s == "done" ? theme.accent : c.s == "miss" ? .clear : theme.soft)
                            .overlay { if c.s == "miss" { RoundedRectangle(cornerRadius: 2).strokeBorder(theme.line, lineWidth: 2) } }
                            .frame(width: 14, height: 14)
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Finished on \(cells.count { $0.s == "done" }) days, missed \(cells.count { $0.s == "miss" })")
    }
}

struct HabitForm: View {
    @Environment(AppModel.self) private var model
    let id: String?
    let was: HabitDraft
    let close: () -> Void
    @State private var draft: HabitDraft
    init(id: String?, was: HabitDraft, close: @escaping () -> Void) { self.id = id; self.was = was; self.close = close; _draft = State(initialValue: was) }

    private var ready: Bool { ![draft.name, draft.perk].contains { $0.trimmingCharacters(in: .whitespaces).isEmpty } }
    private func save() { guard ready else { return }; model.saveHabit(id, draft); close() }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(id == nil ? "Add habit" : "Edit habit").font(.heading(20)).accessibilityAddTraits(.isHeader)
            Labeled("Habit") { TextBox(name: "Habit", text: $draft.name, hint: "Morning run", focus: id == nil ? 1 : 0, submit: save) }
            Labeled("Perk name") { TextBox(name: "Perk name", text: $draft.perk, hint: "Iron Will", submit: save) }.help("You earn it after 21 days, in a row or not")
            if let id { Labeled("Last 16 weeks") { HistoryGrid(cells: model.history("habit", id)) } }
            FormButtons(save: id == nil ? "Add habit" : "Save habit", ready: ready, onSave: save, onCancel: close) {} delete: {
                if let id { Button("Delete habit") { close(); model.deleteHabit(id) }.buttonStyle(.danger) }
            }
        }
        .interactiveDismissDisabled(draft != was)
    }
}
