import SwiftUI

struct CalendarPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    @Environment(\.roomy) private var roomy
    @Binding var view: String
    @State private var width: CGFloat = 0
    private let hour: CGFloat = 48
    private var gutter: CGFloat { wide ? 56 : 44 }
    private var gap: CGFloat { wide ? 6 : 4 }

    var body: some View {
        let day = model.calendarDay.isEmpty ? model.today.day : model.calendarDay
        let data = model.calendar(view, day)
        let side = view != "month" && !(data.late.isEmpty && data.undated.isEmpty)
        VStack(alignment: .leading, spacing: 16) {
            controls(day, data)
            let layout = roomy ? AnyLayout(HStackLayout(alignment: .top, spacing: 32)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 32))
            layout {
                Group { if view == "month" { month(data) } else { planner(data) } }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                if side {
                    VStack(alignment: .leading, spacing: 24) {
                        if !data.late.isEmpty { VStack(alignment: .leading, spacing: 0) { SectionTitle("Late"); QuestList(quests: data.late, cap: 5, small: true) } }
                        if !data.undated.isEmpty { VStack(alignment: .leading, spacing: 0) { SectionTitle("No date"); QuestList(quests: data.undated, cap: 6, small: true) } }
                    }
                    .frame(width: roomy ? 280 : nil)
                }
            }
        }
    }

    @ViewBuilder private func controls(_ day: String, _ data: CalendarData) -> some View {
        let steps = HStack(spacing: 4) {
            Button { model.calendarDay = model.step(view, day, -1) } label: { Icon("prev") }.buttonStyle(OutpostButton(padding: 10)).accessibilityLabel("Previous").help("Previous")
            Button("Today") { model.calendarDay = data.today }.buttonStyle(.soft).disabled(day == data.today)
            Button { model.calendarDay = model.step(view, day, 1) } label: { Icon("next") }.buttonStyle(OutpostButton(padding: 10)).accessibilityLabel("Next").help("Next")
        }.fixedSize()
        let add = Button("Add quest") { model.newQuest(date: view == "day" ? day : data.today) }.buttonStyle(.primary).fixedSize()
        if wide {
            HStack(spacing: 12) { views.fixedSize(); steps; Spacer(minLength: 0); add }
        } else {
            VStack(spacing: 8) { views; HStack { steps; Spacer(minLength: 0); add } }
        }
    }
    private var views: some View {
        HStack(spacing: 0) {
            ForEach([("day", "Day"), ("3day", "3 days"), ("week", "Week"), ("month", "Month")], id: \.0) { id, name in
                Button { view = id } label: {
                    Text(name).font(.medium()).lineLimit(1).foregroundStyle(id == view ? theme.background : theme.muted)
                        .padding(.horizontal, wide ? 14 : 4).frame(maxWidth: wide ? nil : .infinity, minHeight: wide ? 34 : 38)
                        .background(id == view ? theme.ink : .clear, in: .rect(cornerRadius: 6)).contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityAddTraits(id == view ? .isSelected : [])
            }
        }
        .padding(3).background(theme.soft, in: .rect(cornerRadius: 8))
        .accessibilityElement(children: .contain).accessibilityLabel("Days shown")
    }

    // MARK: hours

    @ViewBuilder private func planner(_ data: CalendarData) -> some View {
        let n = CGFloat(max(1, data.days.count))
        let any = data.days.contains { !$0.anyTime.isEmpty }
        if view == "week", !wide {
            // a phone shows part of the week at a time and scrolls sideways; the hours stay put
            let top: CGFloat = 42, chips = CGFloat(data.days.map { min(5, $0.anyTime.count) }.max() ?? 0) * 29 + 7
            HStack(alignment: .top, spacing: gap) {
                VStack(spacing: 0) {
                    Color.clear.frame(height: top)
                    if any { anyLabel.frame(height: chips, alignment: .top) }
                    hours(data)
                }
                .frame(width: gutter)
                ScrollViewReader { across in
                    ScrollView(.horizontal, showsIndicators: false) {
                        VStack(spacing: 0) {
                            heads(data, 104).frame(height: top, alignment: .top)
                            if any { anyTime(data, 104).frame(height: chips, alignment: .top) }
                            columns(data, 104)
                        }
                    }
                    .padding(.trailing, -16)
                    .onAppear { across.scrollTo(data.today, anchor: .leading) }
                }
            }
        } else {
            let column = max(0, (width - gutter - gap * n) / n)
            LazyVStack(spacing: 0, pinnedViews: .sectionHeaders) {
                Section {
                    if any { HStack(alignment: .top, spacing: gap) { anyLabel; anyTime(data, column) }.padding(.bottom, 10) }
                    HStack(alignment: .top, spacing: gap) { hours(data); columns(data, column) }
                } header: {
                    if data.days.count > 1 {
                        HStack(spacing: gap) { Color.clear.frame(width: gutter, height: 1); heads(data, column) }.padding(.bottom, 6).background(theme.background)
                    }
                }
            }
        }
    }
    private func open(_ d: CalendarData.Day) { model.calendarDay = d.key; view = "day" }

    private func heads(_ data: CalendarData, _ column: CGFloat) -> some View {
        HStack(spacing: gap) {
            ForEach(data.days) { d in
                DayLink(label: "\(d.name) \(d.number)", current: d.isToday, height: 36) { open(d) }
                    .frame(width: column).accessibilityLabel(d.label).id(d.key)
            }
        }
    }
    private var anyLabel: some View {
        Text("Any time").font(.text(12)).foregroundStyle(theme.muted).fixedSize(horizontal: false, vertical: true).padding(.top, 4).frame(width: gutter, alignment: .leading)
    }
    private func anyTime(_ data: CalendarData, _ column: CGFloat) -> some View {
        HStack(alignment: .top, spacing: gap) {
            ForEach(data.days) { d in
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(data.days.count == 1 ? d.anyTime : Array(d.anyTime.prefix(4))) { QuestChip(quest: $0) }
                    if data.days.count > 1, d.anyTime.count > 4 { more(d.anyTime.count - 4) { open(d) } }
                }
                .frame(width: column)
            }
        }
    }
    private func more(_ n: Int, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Text("\(n) more").font(.text(13)).foregroundStyle(theme.muted).padding(.horizontal, 8) }.buttonStyle(.plain)
    }
    private func hours(_ data: CalendarData) -> some View {
        ZStack(alignment: .topLeading) {
            Color.clear
            ForEach(Array(data.hours.enumerated()), id: \.offset) { i, label in
                if i > 0 { Text(label.replacingOccurrences(of: ":00", with: "")).font(.text(wide ? 13 : 12)).foregroundStyle(theme.muted).lineLimit(1).frame(height: 18).offset(y: CGFloat(i) * hour - 9) }
            }
        }
        .frame(width: gutter, height: CGFloat(data.to - data.from) * hour)
    }
    private func columns(_ data: CalendarData, _ column: CGFloat) -> some View {
        HStack(alignment: .top, spacing: gap) { ForEach(data.days) { dayColumn($0, data, column).frame(width: column) } }
    }

    private func dayColumn(_ d: CalendarData.Day, _ data: CalendarData, _ column: CGFloat) -> some View {
        let height = CGFloat(data.to - data.from) * hour, y = { (m: Int) in CGFloat(m - data.from * 60) / 60 * hour }
        return ZStack(alignment: .topLeading) {
            Canvas { g, size in
                for i in 0..<max(0, data.to - data.from) { g.fill(Path(CGRect(x: 0, y: CGFloat(i) * hour, width: size.width, height: 1)), with: .color(theme.rule)) }
            }
            .contentShape(.rect)
            .onTapGesture { p in
                let m = min(23 * 60 + 30, data.from * 60 + Int(p.y / hour * 2) * 30)
                model.newQuest(date: d.key, time: String(format: "%02d:%02d", m / 60, m % 60))
            }
            .help("Add a quest here")
            .accessibilityLabel("Add a quest on \(d.label)").accessibilityAddTraits(.isButton)
            .accessibilityAction { model.newQuest(date: d.key) }
            ForEach(d.blocks) { b in
                let w = column / CGFloat(b.lanes), h = CGFloat(b.end - b.start) / 60 * hour - 2
                let lines = max(1, Int((h - 6) / 18)), clock = lines > 1 && b.lanes == 1
                Button { model.edit(b.quest) } label: {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(b.quest.title).font(.medium(wide ? 14 : 13)).strikethrough(b.quest.done).lineLimit(lines - (clock ? 1 : 0))
                        if clock { Text(b.quest.clock).font(.text(13)).lineLimit(1) }
                    }
                    .multilineTextAlignment(.leading)
                    .foregroundStyle(theme.onFill(b.quest.type, done: b.quest.done))
                    .padding(.horizontal, wide ? 8 : 5).padding(.vertical, lines == 1 ? 1 : 3)
                    .frame(width: max(0, w - 3), height: max(0, h), alignment: lines == 1 ? .leading : .topLeading)
                    .background(theme.fill(b.quest.type, done: b.quest.done), in: .rect(cornerRadius: 4))
                    .clipped().contentShape(.rect)
                }
                .buttonStyle(.plain).help(b.quest.title)
                .accessibilityLabel("\(b.quest.title), \(b.quest.typeName), \(b.quest.clock)\(b.quest.done ? ", finished" : "")")
                .contextMenu { QuestActions(quest: b.quest) }
                .offset(x: CGFloat(b.lane) * w, y: y(b.start))
            }
            if let now = d.nowMinute {
                VStack(spacing: 0) {
                    Color.clear.frame(height: max(0, y(now) - 4))
                    theme.accent.frame(height: 2).overlay(alignment: .leading) { theme.accent.frame(width: 10, height: 10) }.padding(.vertical, 4).id("now")
                }
                .allowsHitTesting(false).accessibilityHidden(true)
            }
        }
        .frame(height: height, alignment: .top)
    }

    // MARK: month

    private func month(_ data: CalendarData) -> some View {
        VStack(spacing: 1) {
            HStack(spacing: wide ? 6 : 3) {
                ForEach(data.days.prefix(7)) {
                    Text($0.name).foregroundStyle(theme.muted).padding(.horizontal, wide ? 8 : 0).padding(.vertical, 4)
                        .frame(maxWidth: .infinity, alignment: wide ? .leading : .center)
                }
            }
            .accessibilityHidden(true)
            ForEach(Array(stride(from: 0, to: data.days.count, by: 7)), id: \.self) { week in
                HStack(alignment: .top, spacing: wide ? 6 : 3) { ForEach(data.days[week..<min(week + 7, data.days.count)]) { cell($0) } }
            }
        }
    }

    private func cell(_ d: CalendarData.Day) -> some View {
        VStack(alignment: wide ? .leading : .center, spacing: 2) {
            DayLink(label: "\(d.number)", current: d.isToday, height: 32, quiet: !d.inMonth) { open(d) }.frame(width: 32)
                .accessibilityLabel("\(d.label), \(d.all.count) quests")
            if wide {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(d.all.prefix(d.all.count > 4 ? 3 : 4)) { QuestChip(quest: $0) }
                    if d.all.count > 4 { more(d.all.count - 3) { open(d) } }
                }
            } else {
                // no room for words on a phone: one square for each quest
                Flow(spacing: 3, lineSpacing: 3) {
                    ForEach(d.all.prefix(d.all.count > 4 ? 3 : 4)) { q in RoundedRectangle(cornerRadius: 2).fill(theme.fill(q.type, done: q.done)).frame(width: 10, height: 10) }
                }
                .padding(.top, 2)
            }
        }
        .padding(.top, 4).padding(.bottom, 8)
        .frame(maxWidth: .infinity, minHeight: wide ? 124 : 76, alignment: wide ? .topLeading : .top)
        .overlay(alignment: .top) { Rule() }
        .contentShape(.rect).onTapGesture { if !wide { open(d) } }
    }
}

private struct DayLink: View {
    @Environment(\.theme) private var theme
    @State private var hover = false
    let label: String
    let current: Bool
    let height: CGFloat
    var quiet = false
    let open: () -> Void
    var body: some View {
        Button(action: open) {
            Text(label).font(.medium()).lineLimit(1).minimumScaleFactor(0.8)
                .foregroundStyle(current ? theme.background : quiet ? theme.muted.opacity(0.8) : theme.ink)
                .frame(maxWidth: .infinity, minHeight: height)
                .background(current ? theme.ink : hover ? theme.soft : .clear, in: .rect(cornerRadius: 8)).contentShape(.rect)
        }
        .buttonStyle(.plain).onHover { hover = $0 }
    }
}

struct QuestChip: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    let quest: Quest
    var body: some View {
        Button { model.edit(quest) } label: {
            Text(quest.title).font(.text(wide ? 14 : 13)).strikethrough(quest.done).lineLimit(1)
                .foregroundStyle(theme.onFill(quest.type, done: quest.done))
                .padding(.horizontal, wide ? 8 : 5).frame(maxWidth: .infinity, minHeight: 26, alignment: .leading)
                .background(theme.fill(quest.type, done: quest.done), in: .rect(cornerRadius: 4)).contentShape(.rect)
        }
        .buttonStyle(.plain).help(quest.title)
        .accessibilityLabel("\(quest.title), \(quest.typeName)")
        .contextMenu { QuestActions(quest: quest) }
    }
}
