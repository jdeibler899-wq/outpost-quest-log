import SwiftUI
import UniformTypeIdentifiers

struct SettingsPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    @Environment(\.openURL) private var openURL
    @State private var export: BackupFile?
    @State private var exporting = false
    @State private var importing = false
    @State private var restoring: (json: String, items: Int)?
    @State private var askRestore = false
    @State private var askDelete = false
    @State private var badFile = false
    @State private var signingIn = false

    var body: some View {
        let s = model.settings
        VStack(alignment: .leading, spacing: wide ? 32 : 24) {
            section("Theme") {
                LazyVGrid(columns: wide ? [GridItem(.adaptive(minimum: 190), spacing: 10)] : Array(repeating: GridItem(.flexible(), spacing: 10), count: 2), spacing: 10) {
                    ForEach(Theme.all) { ThemeCard(card: $0, on: $0.id == s.theme) }
                }
            }
            Columns {
                section("General") {
                    row("Alerts") {
                        Select(name: "Alerts", options: [.init(id: -1, name: "Off")] + s.leads.map { .init(id: $0.value, name: $0.name) },
                               value: Binding(get: { s.alertsOn && model.permission == .allowed ? s.alertLead : -1 }, set: { lead in Task { await model.setAlerts(lead: lead < 0 ? nil : lead) } })).frame(width: 190)
                    }
                    if model.permission == .denied {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Notifications are blocked for Outpost.").foregroundStyle(theme.main)
                            Button("Open notification settings") { openURL(notificationSettings) }.buttonStyle(.soft)
                        }
                        .padding(.bottom, 12)
                    }
                    Rule()
                    row("Day ends at") { Select(name: "Day ends at", options: s.dayEnds.map { .init(id: $0.value, name: $0.name) }, value: Binding(get: { s.dayEnd }, set: model.setDayEnd)).frame(width: 190) }
                        .help("Main quests still open at this time count as missed")
                    #if os(iOS)
                    Rule()
                    row("Vibration") { Toggle("Vibration", isOn: Binding(get: { s.haptics }, set: model.setHaptics)).toggleStyle(OutpostSwitch()).accessibilityLabel("Vibration") }
                    #endif
                }
                section("Areas") {
                    LazyVGrid(columns: wide ? [GridItem(.adaptive(minimum: 180), spacing: 10)] : Array(repeating: GridItem(.flexible(), spacing: 10), count: 2), spacing: 10) {
                        ForEach(s.areas) { AreaField(area: $0) }
                    }
                    .padding(.top, 8)
                }
            }
            Columns {
                section("Accounts") {
                    row("Apple Calendar") {
                        Toggle("Apple Calendar", isOn: Binding(get: { model.calendarOn }, set: { on in Task { await model.setCalendar(on) } }))
                            .toggleStyle(OutpostSwitch()).accessibilityLabel("Apple Calendar")
                    }
                    .help("Dated quests appear in Apple Calendar, and changes there come back")
                    Rule()
                    row("Claude") {
                        Toggle("Claude", isOn: Binding(get: { model.connector.on }, set: { on in Task { if on { await model.connector.connect() } else { await model.connector.turnOff() } } }))
                            .toggleStyle(OutpostSwitch()).accessibilityLabel("Claude").disabled(model.connector.connecting)
                    }
                    .help("Claude can read and change your quests and lists from anywhere")
                    #if os(macOS)
                    Rule()
                    row("Claude on this Mac") {
                        Toggle("Claude on this Mac", isOn: Binding(get: { model.claudeOn }, set: model.setClaude)).toggleStyle(OutpostSwitch()).accessibilityLabel("Claude on this Mac")
                    }
                    .help("Claude on this Mac can read and change your quests and lists")
                    #endif
                    // no Google row in a build that has no way to sign in
                    if AppConfig.googleClientID != nil {
                        Rule()
                        row(model.account.user?.email.nonEmpty ?? "Google", logo: "logo-google") {
                            if model.account.user == nil {
                                Button("Sign in with Google", action: signIn).disabled(signingIn).help("Keeps your quests the same here, on the website and on your other devices")
                            } else {
                                if model.account.expired { Button("Sign in again", action: signIn) }
                                Button("Sign out") { model.signOut() }
                            }
                        }
                    }
                    if let problem = model.connector.problem { Text(problem).foregroundStyle(theme.main).padding(.bottom, 12) }
                    if let problem = model.syncProblem { Text(problem).foregroundStyle(theme.main).padding(.bottom, 12) }
                }
                section("Your data") {
                    row("Backup") {
                        Button("Save backup") { if let b = model.backup() { export = BackupFile(name: b.name, text: b.json); exporting = true } }
                        Button("Restore backup") { importing = true }
                    }
                    Rule()
                    row("All quests and habits") { Button("Delete everything") { askDelete = true }.buttonStyle(.danger) }
                }
            }
        }
        .fileExporter(isPresented: $exporting, document: export, contentType: .json, defaultFilename: export?.name) { _ in }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json]) { read($0) }
        .alert("Restore this backup?", isPresented: $askRestore, presenting: restoring) { r in
            Button("Add to what’s here") { model.addBackup(r.json) }
            Button("Replace everything", role: .destructive) { model.restore(r.json) }
            Button("Cancel", role: .cancel) {}
        } message: { r in Text("The backup has \(r.items) items. Replacing removes what’s \(model.synced ? "on all your synced devices" : "here") now.") }
        .alert("Delete everything?", isPresented: $askDelete) {
            Button("Delete everything", role: .destructive) { model.deleteEverything() }
            Button("Cancel", role: .cancel) {}
        } message: { Text(model.synced ? "This deletes every quest, habit and score on all your synced devices." : "This deletes every quest, habit and score on this device.") }
        .alert("That file isn’t an Outpost backup", isPresented: $badFile) { Button("OK", role: .cancel) {} }
    }

    private var notificationSettings: URL {
        #if os(iOS)
        URL(string: UIApplication.openNotificationSettingsURLString)!
        #else
        URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension")!
        #endif
    }
    private func signIn() {
        signingIn = true
        Task { await model.signIn(); signingIn = false }
    }
    private func read(_ result: Result<URL, any Error>) {
        guard case .success(let url) = result else { return }
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        guard let json = try? String(contentsOf: url, encoding: .utf8), let items = model.readBackup(json) else { badFile = true; return }
        restoring = (json, items)
        askRestore = true
    }

    private func section(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.heading(20)).foregroundStyle(theme.ink).accessibilityAddTraits(.isHeader).padding(.bottom, 8)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .topLeading)
    }
    private func row(_ name: String, logo: String? = nil, @ViewBuilder control: () -> some View) -> some View {
        Flowing {
            HStack(spacing: 10) { if let logo { Icon(logo).foregroundStyle(theme.side) }; Text(name).foregroundStyle(theme.ink) }
            HStack(spacing: 8) { control() }.buttonStyle(.soft).fixedSize()
        }
        .padding(.vertical, 8).frame(minHeight: 60)
    }
}

/// Name at the left and control at the right, or under it when both don't fit.
private struct Flowing<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 16) { Group(subviews: content) { parts in parts[0].lineLimit(1); Spacer(minLength: 0); parts[1] } }
            VStack(alignment: .leading, spacing: 8) { content }.frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// Two sections side by side when there is room.
private struct Columns<Content: View>: View {
    @Environment(\.roomy) private var roomy
    @Environment(\.wide) private var wide
    @ViewBuilder let content: Content
    var body: some View {
        let layout = roomy ? AnyLayout(HStackLayout(alignment: .top, spacing: 56)) : AnyLayout(VStackLayout(alignment: .leading, spacing: wide ? 32 : 24))
        layout { content }
    }
}

private struct ThemeCard: View {
    @Environment(AppModel.self) private var model
    @Environment(\.wide) private var wide
    @State private var hover = false
    let card: Theme
    let on: Bool
    var body: some View {
        Button { model.setTheme(card.id) } label: {
            HStack(spacing: wide ? 12 : 8) {
                HStack(spacing: 4) {
                    ForEach([card.accent, card.fill("main", done: false), card.fill("side", done: false)], id: \.self) { RoundedRectangle(cornerRadius: 2).fill($0).frame(width: wide ? 14 : 9, height: 24) }
                }
                Text(card.name).font(.medium()).foregroundStyle(card.ink).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, wide ? 14 : 10).padding(.vertical, 8).frame(maxHeight: .infinity).frame(minHeight: 56)
            .background(card.background, in: .rect(cornerRadius: 10))
            .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(on ? card.accent : card.line, lineWidth: on ? 3 : hover ? 2 : 1) }
            .contentShape(.rect)
        }
        .buttonStyle(.plain).onHover { hover = $0 }
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

private extension String { var nonEmpty: String? { isEmpty ? nil : self } }

private struct AreaField: View {
    @Environment(AppModel.self) private var model
    let area: SettingsData.Named
    @State private var text = ""
    var body: some View {
        TextBox(name: "Area name", text: $text, submit: save, left: save)
            .onAppear { text = area.name }
            .onChange(of: area.name) { text = area.name }
    }
    private func save() {
        let name = String(text.trimmingCharacters(in: .whitespaces).prefix(24))
        if name.isEmpty { text = area.name } else if name != area.name { model.renameArea(area.id, name) }
    }
}

struct BackupFile: FileDocument {
    static let readableContentTypes = [UTType.json]
    var name = ""
    var text = ""
    init(name: String, text: String) { self.name = name; self.text = text }
    init(configuration: ReadConfiguration) throws { text = String(decoding: configuration.file.regularFileContents ?? Data(), as: UTF8.self) }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: Data(text.utf8)) }
}
