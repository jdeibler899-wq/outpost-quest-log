import SwiftUI
#if os(iOS)
import BackgroundTasks
#endif

@main
struct OutpostApp: App {
    #if os(iOS)
    @UIApplicationDelegateAdaptor(Delegate.self) private var delegate
    #else
    @NSApplicationDelegateAdaptor(Delegate.self) private var delegate
    #endif
    @Environment(\.scenePhase) private var phase
    private let model = AppModel.shared

    var body: some Scene {
        #if os(macOS)
        Window("Outpost", id: "main") { root.frame(minWidth: 420, minHeight: 480) }
            .windowStyle(.hiddenTitleBar)
            .defaultSize(width: 1080, height: 760)
            .commands { commands }
        #else
        WindowGroup { root }
            .onChange(of: phase) { _, now in if now == .background { Self.refreshLater(); finishSync() } }
            .backgroundTask(.appRefresh(AppConfig.refreshTask)) { await Self.refreshInBackground() }
        #endif
    }

    private var root: some View {
        themed(RootView())
            .task(id: phase) {
                guard phase != .background else { return }
                while !Task.isCancelled {
                    await model.tick()
                    try? await Task.sleep(for: .seconds(20))
                }
            }
    }
    private func themed(_ view: some View) -> some View {
        view.environment(model).environment(\.theme, model.theme)
            .tint(model.theme.accent).preferredColorScheme(model.theme.scheme)
    }

    #if os(macOS)
    @CommandsBuilder private var commands: some Commands {
        CommandGroup(replacing: .appSettings) { Button("Settings…") { model.page = .settings }.keyboardShortcut(",") }
        CommandGroup(replacing: .newItem) {
            Button("New Quest") { model.newQuest() }.keyboardShortcut("n")
            Button("Quick Add") { model.page = .today; model.addFocus += 1 }.keyboardShortcut("l")
        }
        CommandGroup(before: .toolbar) {
            Button("Today") { model.page = .today }.keyboardShortcut("1")
            Button("Calendar") { model.page = .calendar }.keyboardShortcut("2")
            Button("Progress") { model.page = .progress }.keyboardShortcut("3")
            Button("Settings") { model.page = .settings }.keyboardShortcut("4")
            Divider()
        }
        CommandMenu("Quest") {
            Button("Undo Last Change") { model.undo() }.keyboardShortcut("z", modifiers: [.command, .option])
        }
    }
    #else
    /// iOS chooses the moment. Each run brings in changes from other devices and
    /// tops up the alerts, so they stay right on days the app isn't opened.
    static func refreshLater() {
        let request = BGAppRefreshTaskRequest(identifier: AppConfig.refreshTask)
        request.earliestBeginDate = .now.addingTimeInterval(30 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }
    static func refreshInBackground() async {
        await MainActor.run { refreshLater() }
        await AppModel.shared.tick()
    }
    /// A change made just before leaving the app still gets sent.
    private func finishSync() {
        var id = UIBackgroundTaskIdentifier.invalid
        let end = { UIApplication.shared.endBackgroundTask(id); id = .invalid }
        id = UIApplication.shared.beginBackgroundTask(expirationHandler: end)
        Task { await model.updateAlerts(); await model.syncNow(); end() }
    }
    #endif
}

#if os(iOS)
final class Delegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        AppModel.shared.start()   // before launch ends, or a tapped alert is lost
        return true
    }
}
#else
final class Delegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) { AppModel.shared.start() }
}
#endif
