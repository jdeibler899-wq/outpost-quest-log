import SwiftUI

/// The website's color themes, read from css/themes.css by `npm run build:native`.
struct Theme: Decodable, Identifiable {
    let id: String
    let name: String
    let dark: Bool
    let colors: [String: String]

    static let all: [Theme] = {
        guard let url = Bundle.main.url(forResource: "themes", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let list = try? JSONDecoder().decode([Theme].self, from: data) else { return [] }
        return list
    }()
    static func named(_ id: String) -> Theme { all.first { $0.id == id } ?? all[0] }

    private func color(_ key: String) -> Color { Color(hex: colors[key] ?? "#808080") }
    var background: Color { color("bg") }
    var ink: Color { color("ink") }
    var muted: Color { color("muted") }
    var soft: Color { color("soft") }
    var softHigh: Color { color("soft-hi") }
    var sheet: Color { color("sheet") }
    var line: Color { color("line") }
    var rule: Color { color("rule") }
    var accent: Color { color("acc") }
    var onAccent: Color { color("on-acc") }
    var next: Color { color("next") }
    var nextInk: Color { color("next-ink") }
    var nextMuted: Color { color("next-muted") }
    var main: Color { color("main") }
    var side: Color { color("side") }
    var scheme: ColorScheme { dark ? .dark : .light }

    /// Red for main quests and blue for side quests; nothing else has a color.
    func text(_ type: String, onNext: Bool = false) -> Color {
        switch type {
        case "main": color(onNext ? "next-main" : "main")
        case "side": color(onNext ? "next-side" : "side")
        default: onNext ? nextMuted : muted
        }
    }
    func fill(_ type: String, done: Bool) -> Color {
        if done { return color("block-done") }
        switch type {
        case "main": return color("main-fill")
        case "side": return color("side-fill")
        default: return color("block")
        }
    }
    func onFill(_ type: String, done: Bool) -> Color {
        if done { return muted }
        return type == "main" || type == "side" ? .white : ink
    }
}

extension Color {
    init(hex: String) {
        let v = UInt32(hex.dropFirst(), radix: 16) ?? 0
        self.init(.sRGB, red: Double(v >> 16 & 255) / 255, green: Double(v >> 8 & 255) / 255, blue: Double(v & 255) / 255)
    }
}

extension EnvironmentValues {
    @Entry var theme = Theme.named("field")
    /// Wider than a phone: rows are one line and the tabs sit at the top.
    @Entry var wide = false
    /// Room for two columns side by side.
    @Entry var roomy = false
}
