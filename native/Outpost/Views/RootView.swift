import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @AppStorage("calendar-view") private var calendarView = "day"
    @State private var width: CGFloat = 0
    @State private var typing = false

    var body: some View {
        @Bindable var model = model
        let wide = width > 760
        VStack(spacing: 0) {
            // keeps the page from scrolling under the window buttons or the status bar
            theme.background.frame(height: 1)
            ScrollViewReader { scroll in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        header(wide)
                        page
                    }
                    .padding(.horizontal, wide ? 40 : 16).padding(.bottom, wide ? 64 : 24)
                    .frame(maxWidth: 1600).frame(maxWidth: .infinity)
                }
                .id(model.page)
                .onAppear { toNow(scroll) }
                .onChange(of: model.page) { toNow(scroll) }
                #if os(iOS)
                .scrollDismissesKeyboard(.interactively)
                .refreshable { await model.tick() }
                #endif
            }
            if !wide, !typing { bottomTabs }
        }
        #if os(iOS)
        // the tabs would otherwise ride up on top of the keyboard
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in typing = true }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in typing = false }
        #endif
        .font(.text())
        .background(theme.background.ignoresSafeArea())
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .environment(\.wide, wide).environment(\.roomy, width > 1100)
        .overlay(alignment: .bottom) { ToastView().padding(.bottom, wide || typing ? 24 : 80) }
        .sheet(item: $model.editing) { editing in
            Dialog {
                switch editing {
                case .newQuest(let draft): QuestForm(id: nil, occ: nil, was: draft, dialog: true) { model.editing = nil }
                case .quest(let id, let occ, let draft): QuestForm(id: id, occ: occ, was: draft, dialog: true) { model.editing = nil }
                case .habit(let id, let draft): HabitForm(id: id, was: draft) { model.editing = nil }
                }
            }
            .environment(\.theme, theme)
        }
    }

    @ViewBuilder private var page: some View {
        switch model.page {
        case .today: TodayPage()
        case .upcoming: UpcomingPage()
        case .lists: ListsPage()
        case .calendar: CalendarPage(view: $calendarView)
        case .progress: ProgressPage()
        case .settings: SettingsPage()
        }
    }
    private var title: String {
        switch model.page {
        case .today: model.today.title
        case .calendar: model.calendar(calendarView, model.calendarDay).title
        case .progress: "Progress"
        case .upcoming: "Upcoming"
        case .lists: "Lists"
        case .settings: "Settings"
        }
    }
    /// The calendar opens at the current time when that is below the fold.
    private func toNow(_ scroll: ScrollViewProxy) {
        guard model.page == .calendar, calendarView != "month" else { return }
        Task { try? await Task.sleep(for: .milliseconds(50)); scroll.scrollTo("now", anchor: UnitPoint(x: 0, y: 0.33)) }
    }

    private func header(_ wide: Bool) -> some View {
        HStack(spacing: 24) {
            Text(title).font(.title(wide ? 32 : 26)).foregroundStyle(theme.ink).lineLimit(1).minimumScaleFactor(0.7).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            if wide { HStack(spacing: 4) { ForEach(Page.allCases, id: \.self) { TopTab(page: $0) } }.fixedSize() }
        }
        .frame(minHeight: wide ? 40 : 0)
        #if os(macOS)
        .padding(.top, wide ? 8 : 4)    // below the window buttons
        #else
        .padding(.top, wide ? 24 : 16)
        #endif
        .padding(.bottom, wide ? 20 : 14)
    }

    private var bottomTabs: some View {
        HStack(spacing: 0) {
            ForEach(Page.allCases, id: \.self) { p in
                let on = model.page == p
                Button { model.page = p } label: {
                    VStack(spacing: 2) { Icon(p.rawValue); Text(p.name).font(.medium(12)).lineLimit(1).minimumScaleFactor(0.8) }
                        .foregroundStyle(on ? theme.ink : theme.muted)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .background(on ? theme.soft : .clear, in: .rect(cornerRadius: 8)).contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.horizontal, 8).padding(.vertical, 6)
        .background(theme.background).overlay(alignment: .top) { Rule() }
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }
}

private struct TopTab: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @State private var hover = false
    let page: Page
    var body: some View {
        let on = model.page == page
        Button { model.page = page } label: {
            Text(page.name).font(.medium()).foregroundStyle(on || hover ? theme.ink : theme.muted)
                .padding(.horizontal, 14).frame(minHeight: 40)
                .background(on || hover ? theme.soft : .clear, in: .rect(cornerRadius: 8)).contentShape(.rect)
        }
        .buttonStyle(.plain).onHover { hover = $0 }.accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// The box quests and habits are edited in away from Today.
struct Dialog<Content: View>: View {
    @Environment(\.theme) private var theme
    @ViewBuilder let content: Content
    var body: some View {
        #if os(macOS)
        ScrollView { content.padding(24) }
            .scrollBounceBehavior(.basedOnSize)
            .frame(width: 640).frame(maxHeight: 640).fixedSize(horizontal: false, vertical: true)
            .modifier(DialogLook(wide: true))
        #else
        ScrollView { content.padding(16).padding(.top, 8) }
            .scrollDismissesKeyboard(.interactively)
            .modifier(DialogLook(wide: false))
        #endif
    }
}
private struct DialogLook: ViewModifier {
    @Environment(\.theme) private var theme
    let wide: Bool
    func body(content: Content) -> some View {
        content.font(.text()).foregroundStyle(theme.ink).environment(\.wide, wide)
            .background(theme.sheet.ignoresSafeArea()).presentationBackground(theme.sheet)
            .tint(theme.accent).preferredColorScheme(theme.scheme)
    }
}

/// What just happened, with Undo.
struct ToastView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme

    var body: some View {
        Group {
            if let toast = model.toast {
                HStack(spacing: 16) {
                    Text(toast.message).font(.text())
                    if let place = toast.show, place != "today" || model.page != .today { action("Show") { model.toast = nil; model.show(place) } }
                    if toast.undo { action("Undo") { model.toast = nil; model.undo() } }
                }
                .foregroundStyle(theme.background)
                .padding(.horizontal, 18).padding(.vertical, 12)
                .background(theme.ink, in: .rect(cornerRadius: 10))
                .padding(.horizontal, 12)
                .transition(.opacity)
                .accessibilityAddTraits(.updatesFrequently)
                .task(id: toast.id) {
                    AccessibilityNotification.Announcement(toast.message).post()
                    try? await Task.sleep(for: .seconds(toast.undo ? 6 : 3))
                    if !Task.isCancelled, model.toast == toast { model.toast = nil }
                }
            }
        }
        .animation(.easeOut(duration: 0.15), value: model.toast)
    }
    private func action(_ name: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Text(name).font(.semibold()).underline().frame(minHeight: 32).contentShape(.rect) }.buttonStyle(.plain)
    }
}
