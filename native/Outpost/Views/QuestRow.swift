import SwiftUI

/// The round box that finishes a quest.
struct CheckCircle: View {
    @Environment(\.theme) private var theme
    @State private var hover = false
    var done: Bool
    var color: Color
    var body: some View {
        Circle().fill(done ? theme.muted : hover ? theme.softHigh : .clear)
            .overlay { Circle().strokeBorder(done ? theme.muted : color, lineWidth: 2) }
            .overlay { if done || hover { Icon("check", size: 14).foregroundStyle(done ? theme.background : theme.ink) } }
            .frame(width: 24, height: 24)
            .padding(8).contentShape(.rect).onHover { hover = $0 }.padding(-8)
    }
}

/// The square box for habits.
struct CheckSquare: View {
    @Environment(\.theme) private var theme
    var done: Bool
    var size: CGFloat = 22
    var empty: Color
    var body: some View {
        RoundedRectangle(cornerRadius: 4).fill(done ? theme.accent : .clear)
            .overlay { RoundedRectangle(cornerRadius: 4).strokeBorder(done ? theme.accent : empty, lineWidth: 2) }
            .overlay { if done { Icon("check", size: size > 24 ? 16 : 14).foregroundStyle(theme.onAccent) } }
            .frame(width: size, height: size)
    }
}

/// A list of quests with a line between them. On Today a quest is edited in its own row.
struct QuestList: View {
    @Environment(AppModel.self) private var model
    let quests: [Quest]
    var cap = Int.max
    var small = false
    @State private var all = false

    var body: some View {
        let long = cap < Int.max && quests.count > cap + 1
        let shown = long && !all ? Array(quests.prefix(cap)) : quests
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(shown.enumerated()), id: \.element.id) { i, q in
                if !small, let edit = model.inline, edit.id == q.id {
                    VStack(spacing: 0) {
                        if i > 0 { Rule() }
                        QuestForm(id: q.questID, occ: q.occ, was: edit.draft, dialog: false) { model.inline = nil }.padding(.vertical, 16)
                    }
                } else if small {
                    MiniRow(quest: q, line: i > 0)
                } else {
                    QuestRow(quest: q, line: i > 0 && q.next.isEmpty && shown[i - 1].next.isEmpty)
                }
            }
            if long { Button(all ? "Show less" : "Show more") { all.toggle() }.buttonStyle(.soft).padding(.top, 8) }
        }
    }
}

struct QuestRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    @State private var drag: CGFloat = 0
    let quest: Quest
    var line = false

    private var isNext: Bool { !quest.next.isEmpty }
    private var quiet: Color { isNext ? theme.nextMuted : theme.muted }
    private var inset: CGFloat { wide ? 12 : 10 }

    var body: some View {
        Group { if wide { oneLine } else { stacked } }
            .hoverRow(inset, resting: isNext ? theme.next : drag > 90 ? theme.softHigh : .clear, hover: isNext ? theme.next : theme.soft)
            .overlay(alignment: .top) { if line { Rule() } }
            .onTapGesture { model.edit(quest) }
            .contextMenu { QuestActions(quest: quest) }
            .padding(.vertical, isNext ? 6 : 0)
            #if os(iOS)
            .offset(x: drag)
            .simultaneousGesture(swipe)
            #endif
    }

    private var oneLine: some View {
        HStack(spacing: 14) {
            Text(quest.time).font(isNext ? .medium() : .text()).monospacedDigit().foregroundStyle(isNext ? theme.nextInk : theme.muted)
                .lineLimit(1).frame(width: 104, alignment: .leading)
            check.frame(width: 24)
            Flow(spacing: 14, lineSpacing: 2) { title; extras }.frame(maxWidth: .infinity, alignment: .leading)
            move
            type.frame(width: 108, alignment: .leading)
            Text(quest.area).foregroundStyle(quiet).lineLimit(1).frame(width: 112, alignment: .leading)
            Icon("next", size: 18).foregroundStyle(quiet).frame(width: 20)
        }
        .padding(.vertical, 6).frame(minHeight: isNext ? 84 : 56)
    }

    private var stacked: some View {
        HStack(alignment: .top, spacing: 12) {
            check.frame(width: 24).padding(.top, isNext ? 2 : 0)
            VStack(alignment: .leading, spacing: 2) {
                Flow(spacing: 14, lineSpacing: 2) { title; extras }.frame(minHeight: 24)
                HStack(spacing: 12) {
                    if !quest.time.isEmpty { Text(quest.time).font(isNext ? .medium() : .text(15)).monospacedDigit().foregroundStyle(isNext ? theme.nextInk : theme.muted) }
                    type
                    if !quest.area.isEmpty { Text(quest.area).foregroundStyle(quiet) }
                }
                .font(.text(isNext ? 16 : 15)).lineLimit(1)
                move.padding(.top, 8)
            }
            Spacer(minLength: 0)
            Icon("next", size: 18).foregroundStyle(quiet).frame(maxHeight: .infinity)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, isNext ? 14 : 10)
    }

    @ViewBuilder private var check: some View {
        // a later day of a repeating quest can’t be finished yet
        if quest.type == "review" || quest.occ.map({ $0 > model.today.day }) == true { Color.clear.frame(width: 24, height: 24) } else {
            Button { model.finish(quest) } label: { CheckCircle(done: quest.done, color: theme.text(quest.type, onNext: isNext)) }
                .buttonStyle(.plain)
                .accessibilityLabel("Finished: \(quest.title)").accessibilityAddTraits(quest.done ? .isSelected : [])
        }
    }
    private var title: some View {
        Button { model.edit(quest) } label: {
            Text(quest.title).font(isNext ? .heading(wide ? 24 : 22) : .medium()).strikethrough(quest.done)
                .foregroundStyle(quest.done ? theme.muted : isNext ? theme.nextInk : theme.ink).multilineTextAlignment(.leading)
        }
        .buttonStyle(.plain).accessibilityHint("Edits the quest")
    }
    private var type: some View {
        Text(quest.typeName).foregroundStyle(quest.done && quest.type != "main" && quest.type != "side" ? quiet : theme.text(quest.type, onNext: isNext)).lineLimit(1)
    }
    @ViewBuilder private var move: some View {
        if let to = quest.moveTo { Button(quest.moveLabel) { model.move(quest.questID, to: to) }.buttonStyle(OutpostButton(kind: .raised)).fixedSize() }
    }
    @ViewBuilder private var extras: some View {
        if isNext { Text(quest.next).font(.medium()).foregroundStyle(theme.nextInk) }
        if !quest.repeats.isEmpty { Icon("repeat", size: 16).foregroundStyle(quiet).help(quest.repeats).accessibilityHidden(false).accessibilityLabel(quest.repeats) }
        if let url = URL(string: quest.placeUrl), !quest.place.isEmpty {
            Link(destination: url) { HStack(spacing: 4) { Icon("pin", size: 16); Text(quest.place).underline() } }
                .buttonStyle(.plain).font(.text(15)).foregroundStyle(quiet).help("Open in Apple Maps")
        }
        ForEach(quest.links.compactMap { l in URL(string: l.url).map { Named(label: l.label, url: $0) } }, id: \.url) { l in
            Link(destination: l.url) { Text(l.label).underline() }.buttonStyle(.plain).font(.text(15)).foregroundStyle(quiet)
        }
    }
    private struct Named { var label: String; var url: URL }

    #if os(iOS)
    /// Swipe right to finish, like the website on a phone.
    private var swipe: some Gesture {
        DragGesture(minimumDistance: 20)
            .onChanged { g in
                guard quest.type != "review", drag > 0 || g.translation.width > abs(g.translation.height) * 1.5 else { return }
                drag = max(0, min(g.translation.width, 140))
            }
            .onEnded { _ in
                let go = drag > 90
                withAnimation(.easeOut(duration: 0.15)) { drag = 0 }
                if go { model.finish(quest) }
            }
    }
    #endif
}

/// The short row beside the calendar.
struct MiniRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    let quest: Quest
    var line = false
    var body: some View {
        HStack(spacing: 12) {
            Button { model.finish(quest) } label: { CheckCircle(done: quest.done, color: theme.text(quest.type)) }
                .buttonStyle(.plain).accessibilityLabel("Finished: \(quest.title)")
            Button { model.edit(quest) } label: { Text(quest.title).font(.medium()).foregroundStyle(theme.ink).multilineTextAlignment(.leading) }.buttonStyle(.plain)
            Spacer(minLength: 0)
            Icon("next", size: 18).foregroundStyle(theme.muted)
        }
        .padding(.vertical, 4).frame(minHeight: 48)
        .hoverRow(8, hover: theme.soft)
        .overlay(alignment: .top) { if line { Rule() } }
        .onTapGesture { model.edit(quest) }
        .contextMenu { QuestActions(quest: quest) }
    }
}

/// The menu on a right-click or long press, the same on every page.
struct QuestActions: View {
    @Environment(AppModel.self) private var model
    let quest: Quest
    var body: some View {
        if let menu = model.menu(quest.questID, quest.occ) {
            if menu.canFinish { Button(menu.done ? "Mark not finished" : "Mark finished") { model.finish(quest) } }
            Button("Edit quest") { model.edit(quest) }
            Divider()
            ForEach(menu.moves) { m in Button(m.label) { model.move(quest.questID, m) } }
            Divider()
            Button("Change to \(menu.otherName)") { model.changeType(quest.questID, menu.otherType) }
            Button("Duplicate") { model.duplicate(quest.questID) }
            Button("Delete", role: .destructive) { model.delete(quest.questID) }
        }
    }
}
