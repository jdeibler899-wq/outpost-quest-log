import SwiftUI

struct ProgressPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    @Environment(\.roomy) private var roomy
    @State private var points = false
    @State private var allRepeats = false
    @State private var copied = false
    @State private var width: CGFloat = 0

    var body: some View {
        if let p = model.progress() {
            VStack(alignment: .leading, spacing: wide ? 32 : 24) {
                let layout = roomy ? AnyLayout(HStackLayout(alignment: .top, spacing: 56)) : AnyLayout(VStackLayout(alignment: .leading, spacing: wide ? 32 : 24))
                layout {
                    happiness(p).frame(width: roomy ? max(0, (width - 56) * 0.6) : nil)
                    outpost(p).frame(maxWidth: .infinity)
                }
                section("Habits") { Button("Add habit") { model.editHabit(nil) }.buttonStyle(.primary) } content: {
                    if p.habits.isEmpty { Text("Pick something to do daily. 21 days earns a perk.").foregroundStyle(theme.muted).padding(.vertical, 12) }
                    weeks(p.habits, open: { model.editHabit($0) }, tick: { model.tickHabit($0, $1) })
                }
                if !p.repeats.isEmpty {
                    section("Repeating quests") {} content: {
                        let long = p.repeats.count > 7
                        weeks(long && !allRepeats ? Array(p.repeats.prefix(6)) : p.repeats, open: { model.edit($0, model.today.day) }, tick: { model.finish($0, $1) })
                        if long { Button(allRepeats ? "Show less" : "Show more") { allRepeats.toggle() }.buttonStyle(.soft).padding(.top, 8) }
                    }
                }
                section("This week") {} content: {
                    let layout = wide ? AnyLayout(HStackLayout(spacing: 16)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
                    layout {
                        Text(p.weekText).font(.heading(24)).foregroundStyle(theme.ink).frame(maxWidth: wide ? .infinity : nil, alignment: .leading)
                        Button { copy() } label: { HStack(spacing: 8) { Icon("logo-claude"); Text(copied ? "Copied" : "Copy week for Claude") } }.buttonStyle(.soft)
                            .help("Copies your week with a request to plan the next one, to paste into a Claude chat")
                    }
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .sheet(isPresented: $points) { Dialog { PointsTable(data: p) { points = false } }.environment(\.theme, theme) }
        }
    }

    private func section(_ title: String, @ViewBuilder action: () -> some View, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 0) { SectionTitle(title, action: action); content() }
    }

    private func copy() {
        #if os(iOS)
        UIPasteboard.general.string = model.weekForClaude
        #else
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(model.weekForClaude, forType: .string)
        #endif
        copied = true
        Task { try? await Task.sleep(for: .seconds(2)); copied = false }
    }

    private func happiness(_ p: ProgressData) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            SectionTitle("Happiness")
            Text("\(p.happiness)").font(.title(wide ? 72 : 56)).foregroundStyle(theme.ink).frame(height: wide ? 72 : 56).padding(.bottom, 8)
                .help("A missed main quest now costs \(p.missCost)")
            HappyChart(days: p.happy, base: wide ? 640 : 360)
        }
    }

    @ViewBuilder private func outpost(_ p: ProgressData) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            SectionTitle("Your outpost") { Button("How points work") { points = true }.buttonStyle(.soft) }
            stat("Level \(p.level)", p.rank, Double(p.xpInto) / Double(max(1, p.xpNeed))) { Text("\(p.xpInto) of \(p.xpNeed) XP").monospacedDigit().foregroundStyle(theme.muted).fixedSize() }
            Rule()
            stat("Threat", "\(p.threat)", Double(p.threat) / Double(max(1, p.raidAt)), help: "Rises when a main quest is missed. A raid hits at \(p.raidAt)") {
                if p.threat > 0 {
                    Button("Fortify for \(p.fortifyCost) scrip") { model.fortify() }.buttonStyle(.soft).fixedSize().disabled(!p.canFortify)
                        .help(p.canFortify ? "Lowers threat by \(p.fortifyAmount)" : "You need \(p.fortifyCost) scrip")
                }
            }
            Rule()
            stat("Scrip", "\(p.scrip)", nil) {}
            if let b = p.bonus {
                Rule()
                let accept = Button("Accept bonus quest") { model.acceptBonus() }.buttonStyle(.soft).fixedSize().help("\(b.xp) XP if you finish it today")
                if wide {
                    HStack(spacing: 16) {
                        Text("Bonus quest").foregroundStyle(theme.muted).frame(width: 92, alignment: .leading)
                        Text(b.title).font(.medium()).foregroundStyle(theme.ink).frame(maxWidth: .infinity, alignment: .leading)
                        accept
                    }
                    .padding(.vertical, 8).frame(minHeight: 64)
                } else {
                    VStack(alignment: .leading, spacing: 4) { Text("Bonus quest").foregroundStyle(theme.muted); Text(b.title).font(.medium()).foregroundStyle(theme.ink); accept.padding(.top, 2) }.padding(.vertical, 8)
                }
            }
        }
    }
    @ViewBuilder private func stat(_ name: String, _ value: String, _ part: Double?, help: String = "", @ViewBuilder action: () -> some View) -> some View {
        let label = Text(name).foregroundStyle(theme.muted).lineLimit(1).help(help)
        let number = Text(value).font(.heading(20)).foregroundStyle(theme.ink).fixedSize()
        if wide {
            HStack(spacing: 16) {
                label.frame(width: 92, alignment: .leading)
                number.frame(minWidth: 104, alignment: .leading)
                if let part { Bar(part: part) } else { Spacer(minLength: 0) }
                action()
            }
            .padding(.vertical, 8).frame(minHeight: 64)
        } else {
            HStack(alignment: .top, spacing: 16) {
                label.frame(width: 76, height: 26, alignment: .leading)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 16) { number; if let part { Bar(part: part) } }.frame(height: 26)
                    action()
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 8).frame(minHeight: 64)
        }
    }

    @ViewBuilder private func weeks(_ rows: [ProgressData.Row], open: @escaping (String) -> Void, tick: @escaping (String, String) -> Void) -> some View {
        if let first = rows.first {
            HStack(spacing: 16) {
                if wide { Spacer(minLength: 0) }
                WeekSquares { i in Text(first.week[i].name.prefix(1)).foregroundStyle(theme.muted) }
                if wide { Color.clear.frame(width: 18, height: 1) }
            }
            .frame(minHeight: 28).accessibilityHidden(true)
            ForEach(Array(rows.enumerated()), id: \.element.id) { i, row in WeekRow(row: row, line: i > 0, open: { open(row.id) }, tick: { tick(row.id, $0) }) }
        }
    }
}

private struct Bar: View {
    @Environment(\.theme) private var theme
    let part: Double
    var body: some View {
        GeometryReader { g in theme.soft.overlay(alignment: .leading) { theme.accent.frame(width: g.size.width * min(1, max(0, part))) } }
            .frame(height: 10).accessibilityHidden(true)
    }
}

/// This week's happiness: straight lines, a square on every day, even a day on its own.
private struct HappyChart: View {
    @Environment(\.theme) private var theme
    let days: [ProgressData.Happy]
    let base: CGFloat      // the width the website draws it at before it is scaled
    var body: some View {
        Canvas { g, size in
            let k = size.width / base, w = base
            let x = { (i: Int) in 14 + CGFloat(i) * (w - 28) / 6 }, y = { (v: Int) in 12 + 122 * (1 - CGFloat(v) / 100) }
            g.scaleBy(x: k, y: k)
            for v in [0, 50, 100] { g.stroke(Path { $0.move(to: CGPoint(x: 0, y: y(v))); $0.addLine(to: CGPoint(x: w, y: y(v))) }, with: .color(theme.rule), lineWidth: 1) }
            var line = Path(), joined = false
            for (i, d) in days.enumerated() {
                guard let v = d.value else { joined = false; continue }
                let p = CGPoint(x: x(i), y: y(v))
                if joined { line.addLine(to: p) } else { line.move(to: p) }
                joined = true
            }
            g.stroke(line, with: .color(theme.accent), lineWidth: 3)
            for (i, d) in days.enumerated() {
                if let v = d.value { g.fill(Path(CGRect(x: x(i) - 5, y: y(v) - 5, width: 10, height: 10)), with: .color(theme.accent)) }
                let label = g.resolve(Text(d.name).font(.text(14)).foregroundStyle(theme.muted)), half = label.measure(in: CGSize(width: 80, height: 40)).width / 2
                g.draw(label, at: CGPoint(x: min(w - half, max(half, x(i))), y: 161))
            }
        }
        .aspectRatio(base / 170, contentMode: .fit)
        .overlay { HStack(spacing: 0) { ForEach(days) { d in Color.clear.contentShape(.rect).help(d.value.map { "\(d.name): \($0)" } ?? "") } } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Happiness this week: " + days.compactMap { d in d.value.map { "\(d.name) \($0)" } }.joined(separator: ", "))
    }
}

/// Seven squares in a row: fixed on a wide window, the full width on a phone.
private struct WeekSquares<Cell: View>: View {
    @Environment(\.wide) private var wide
    @ViewBuilder let cell: (Int) -> Cell
    var body: some View {
        HStack(spacing: 6) { ForEach(0..<7, id: \.self) { i in cell(i).frame(width: wide ? 32 : nil).frame(maxWidth: wide ? nil : .infinity) } }
    }
}

/// One habit or repeating quest with this week's seven days to tick.
private struct WeekRow: View {
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    let row: ProgressData.Row
    let line: Bool
    let open: () -> Void
    let tick: (String) -> Void

    var body: some View {
        let title = Button(action: open) { Text(row.title).font(.medium()).foregroundStyle(theme.ink).multilineTextAlignment(.leading) }.buttonStyle(.plain)
        let note = Text(row.note).foregroundStyle(theme.muted)
        let chevron = Icon("next", size: 18).foregroundStyle(theme.muted)
        Group {
            if wide {
                HStack(spacing: 16) {
                    title.frame(maxWidth: .infinity, alignment: .leading)
                    note.frame(maxWidth: .infinity, alignment: .leading)
                    squares; chevron
                }
                .padding(.vertical, 4).frame(minHeight: 56)
            } else {
                VStack(spacing: 4) {
                    HStack(spacing: 10) { title; Spacer(minLength: 0); note.font(.text(15)); chevron }
                    squares
                }
                .padding(.vertical, 10)
            }
        }
        .hoverRow(8, hover: theme.soft)
        .overlay(alignment: .top) { if line { Rule() } }
        .onTapGesture(perform: open)
    }
    private var squares: some View {
        WeekSquares { i in
            let c = row.week[i]
            if c.due { Square(done: c.done) { tick(c.day) }.disabled(c.future).accessibilityLabel("\(row.title), \(c.label)").accessibilityAddTraits(c.done ? .isSelected : []).help(c.label) }
            else { Color.clear.frame(height: 32) }
        }
    }
    private struct Square: View {
        @Environment(\.theme) private var theme
        @Environment(\.isEnabled) private var enabled
        @State private var hover = false
        let done: Bool
        let tick: () -> Void
        var body: some View {
            Button(action: tick) {
                RoundedRectangle(cornerRadius: 4).fill(done ? theme.accent : .clear)
                    .overlay { RoundedRectangle(cornerRadius: 4).strokeBorder(done ? theme.accent : hover && enabled ? theme.ink : theme.line, lineWidth: 2) }
                    .overlay { if done { Icon("check", size: 16).foregroundStyle(theme.onAccent) } }
                    .frame(height: 32).contentShape(.rect)
            }
            .buttonStyle(.plain).opacity(enabled ? 1 : 0.35).onHover { hover = $0 }
        }
    }
}

private struct PointsTable: View {
    @Environment(\.theme) private var theme
    let data: ProgressData
    let close: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("How points work").font(.heading(20)).accessibilityAddTraits(.isHeader)
            Grid(alignment: .trailing, horizontalSpacing: 12, verticalSpacing: 8) {
                GridRow {
                    Text("Finish a").gridColumnAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                    Text("XP"); Text("Scrip"); Text("Happiness"); Text("Threat")
                }
                .foregroundStyle(theme.muted)
                ForEach(data.points) { p in
                    Rule().gridCellColumns(5)
                    GridRow { Text(p.name); Text("\(p.xp)"); Text(p.scrip == 0 ? "" : "\(p.scrip)"); Text(p.happy == 0 ? "" : "\(p.happy)"); Text(p.threat == 0 ? "" : "\(p.threat)") }
                }
            }
            ForEach(data.pointsNotes, id: \.self) { Text($0).fixedSize(horizontal: false, vertical: true) }
            Button("Close", action: close).buttonStyle(.soft).keyboardShortcut(.cancelAction)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
