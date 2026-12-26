import CoreText
import SwiftUI

// The website's type, controls and spacing (css/app.css), so both look the same.

enum Fonts {
    /// The bundled font files, by file name. Falls back to the system font if one is missing.
    private static let names: [String: String] = {
        var found: [String: String] = [:]
        for file in ["Inter-400", "Inter-500", "Inter-600", "SpaceGrotesk-600", "SpaceGrotesk-700"] {
            guard let url = Bundle.main.url(forResource: file, withExtension: "ttf") else { continue }
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
            let fonts = CTFontManagerCreateFontDescriptorsFromURL(url as CFURL) as? [CTFontDescriptor]
            found[file] = fonts?.first.flatMap { CTFontDescriptorCopyAttribute($0, kCTFontNameAttribute) as? String }
        }
        return found
    }()
    static func make(_ file: String, _ size: CGFloat, _ weight: Font.Weight) -> Font {
        names[file].map { .custom($0, size: size, relativeTo: .body) } ?? .system(size: size, weight: weight)
    }
}

extension Font {
    static func text(_ size: CGFloat = 16) -> Font { Fonts.make("Inter-400", size, .regular) }
    static func medium(_ size: CGFloat = 16) -> Font { Fonts.make("Inter-500", size, .medium) }
    static func semibold(_ size: CGFloat = 16) -> Font { Fonts.make("Inter-600", size, .semibold) }
    static func heading(_ size: CGFloat) -> Font { Fonts.make("SpaceGrotesk-600", size, .semibold) }
    static func title(_ size: CGFloat) -> Font { Fonts.make("SpaceGrotesk-700", size, .bold) }
}

/// The website's line icons, plus its two logos.
struct Icon: View {
    let name: String
    var size: CGFloat = 20
    init(_ name: String, size: CGFloat = 20) { self.name = name; self.size = size }
    var body: some View { Image(name.hasPrefix("logo") ? name : "icon-" + name).resizable().frame(width: size, height: size).accessibilityHidden(true) }
}

struct Rule: View {
    @Environment(\.theme) private var theme
    var body: some View { theme.rule.frame(height: 1).accessibilityHidden(true) }
}

// MARK: buttons

struct OutpostButton: ButtonStyle {
    enum Kind { case soft, primary, danger, raised }
    var kind = Kind.soft
    var height: CGFloat = 40
    var padding: CGFloat = 14
    func makeBody(configuration: Configuration) -> some View { Face(configuration: configuration, style: self) }

    private struct Face: View {
        @Environment(\.theme) private var theme
        @Environment(\.isEnabled) private var enabled
        @State private var hover = false
        let configuration: Configuration
        let style: OutpostButton
        var body: some View {
            let on = enabled && (hover || configuration.isPressed)
            configuration.label.font(.medium()).lineLimit(1)
                .foregroundStyle(style.kind == .primary ? theme.onAccent : style.kind == .danger ? theme.main : theme.ink)
                .padding(.horizontal, style.padding).frame(minHeight: style.height)
                .background(style.kind == .primary ? theme.accent.mix(with: theme.ink, by: on ? 0.14 : 0) : style.kind == .raised ? (on ? theme.background : theme.softHigh) : on ? theme.softHigh : theme.soft, in: .rect(cornerRadius: 8))
                .contentShape(.rect(cornerRadius: 8))
                .opacity(enabled ? 1 : 0.5)
                .onHover { hover = $0 }
        }
    }
}
extension ButtonStyle where Self == OutpostButton {
    static var soft: OutpostButton { .init() }
    static var primary: OutpostButton { .init(kind: .primary) }
    static var danger: OutpostButton { .init(kind: .danger) }
}

// MARK: fields

extension View {
    /// The box around every text field and menu.
    func field(focused: Bool = false, height: CGFloat = 44) -> some View { modifier(FieldBox(focused: focused, height: height)) }
    /// A background that shows while the pointer is over a row.
    func hoverRow(_ inset: CGFloat, radius: CGFloat = 8, resting: Color = .clear, hover: Color) -> some View { modifier(HoverRow(inset: inset, radius: radius, resting: resting, over: hover)) }
}
private struct FieldBox: ViewModifier {
    @Environment(\.theme) private var theme
    let focused: Bool
    let height: CGFloat
    func body(content: Content) -> some View {
        content.foregroundStyle(theme.ink)
            .padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: height, alignment: .leading)
            .background(theme.sheet, in: .rect(cornerRadius: 8))
            .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(focused ? theme.accent : theme.line, lineWidth: focused ? 2 : 1) }
            .contentShape(.rect(cornerRadius: 8))
    }
}
private struct HoverRow: ViewModifier {
    @State private var on = false
    let inset: CGFloat, radius: CGFloat, resting: Color, over: Color
    func body(content: Content) -> some View {
        content.padding(.horizontal, inset)
            .background(on ? over : resting, in: .rect(cornerRadius: radius))
            .contentShape(.rect)
            .onHover { on = $0 }
            .padding(.horizontal, -inset)
    }
}

struct TextBox: View {
    @Environment(\.theme) private var theme
    @FocusState private var focused: Bool
    let name: String
    @Binding var text: String
    var hint = ""
    var focus = 0
    var submit: () -> Void = {}
    var left: () -> Void = {}
    var body: some View {
        TextField(name, text: $text, prompt: Text(hint).foregroundStyle(theme.muted)).textFieldStyle(.plain).labelsHidden()
            .font(.text()).focused($focused).onSubmit(submit).focusEffectDisabled()
            .field(focused: focused).onTapGesture { focused = true }
            .onChange(of: focus, initial: true) { if focus > 0 { focused = true } }
            .onChange(of: focused) { if !focused { left() } }
    }
}
/// Several lines of text.
struct TextArea: View {
    @Environment(\.theme) private var theme
    @FocusState private var focused: Bool
    let name: String
    @Binding var text: String
    var hint = ""
    var lines = 3
    var body: some View {
        TextEditor(text: $text).font(.text()).scrollContentBackground(.hidden).focused($focused).focusEffectDisabled()
            .frame(height: CGFloat(lines) * 22 + 8).padding(.vertical, 6).padding(.horizontal, -5)
            .overlay(alignment: .topLeading) {
                if text.isEmpty { Text(hint).font(.text()).foregroundStyle(theme.muted).padding(.top, 6).allowsHitTesting(false).accessibilityHidden(true) }
            }
            .field(focused: focused).accessibilityLabel(name)
    }
}

struct Option<Value: Hashable>: Identifiable { var id: Value; var name: String }

/// A drop-down list that looks like the website's.
struct Select<Value: Hashable>: View {
    @Environment(\.theme) private var theme
    let name: String
    let options: [Option<Value>]
    @Binding var value: Value
    var height: CGFloat = 44
    var body: some View {
        Menu {
            Picker(name, selection: $value) { ForEach(options) { Text($0.name).tag($0.id) } }.pickerStyle(.inline).labelsHidden()
        } label: {
            HStack(spacing: 12) {
                Text(options.first { $0.id == value }?.name ?? "").font(.text()).lineLimit(1)
                Spacer(minLength: 0)
                Triangle().fill(theme.muted).frame(width: 12, height: 6)
            }
            .field(height: height)
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden)
        .accessibilityLabel(name).accessibilityValue(options.first { $0.id == value }?.name ?? "")
    }
}
private struct Triangle: Shape {
    func path(in r: CGRect) -> Path { Path { $0.move(to: r.origin); $0.addLine(to: CGPoint(x: r.maxX, y: r.minY)); $0.addLine(to: CGPoint(x: r.midX, y: r.maxY)); $0.closeSubpath() } }
}

/// A day or a time that can also be left empty.
struct WhenBox: View {
    enum Kind { case day, time }
    @Environment(\.theme) private var theme
    let name: String
    let kind: Kind
    @Binding var value: String?
    var start: String?          // the day an empty box opens at
    var height: CGFloat = 44
    @State private var open = false

    private var date: Date? { kind == .day ? Stamp.date(day: value) : value.flatMap { Stamp.date(day: "2026-01-15", time: $0) } }
    private var picked: Binding<Date> {
        Binding(get: { date ?? Stamp.date(day: kind == .day ? start : "2026-01-15", time: "17:00") ?? .now },
                set: { value = kind == .day ? Stamp.day($0) : Stamp.time($0) })
    }
    private var shown: String {
        guard let date else { return kind == .day ? "No day" : "No time" }
        return kind == .day ? date.formatted(.dateTime.month(.twoDigits).day(.twoDigits).year()) : date.formatted(.dateTime.hour().minute())
    }

    var body: some View {
        Button {
            if value == nil { picked.wrappedValue = picked.wrappedValue }
            open = true
        } label: {
            HStack(spacing: 8) {
                Text(shown).font(.text()).monospacedDigit().lineLimit(1).foregroundStyle(value == nil ? theme.muted : theme.ink)
                Spacer(minLength: 0)
                Icon(kind == .day ? "calendar" : "clock", size: 18).foregroundStyle(theme.ink)
            }
            .field(focused: open, height: height)
        }
        .buttonStyle(.plain).accessibilityLabel(name).accessibilityValue(shown)
        .popover(isPresented: $open) {
            VStack(spacing: 12) {
                if kind == .day {
                    DatePicker(name, selection: picked, displayedComponents: .date).datePickerStyle(.graphical).labelsHidden()
                        #if os(iOS)
                        .frame(width: 300, height: 320)
                        #endif
                } else {
                    DatePicker(name, selection: picked, displayedComponents: .hourAndMinute).labelsHidden()
                        #if os(iOS)
                        .datePickerStyle(.wheel)
                        #else
                        .datePickerStyle(.stepperField).controlSize(.large)
                        #endif
                }
                Button(kind == .day ? "Clear day" : "Clear time") { value = nil; open = false }.buttonStyle(.soft)
            }
            .padding(16).tint(theme.accent).background(theme.sheet).preferredColorScheme(theme.scheme)
            .presentationCompactAdaptation(.popover)
        }
    }
}

struct OutpostSwitch: ToggleStyle {
    @Environment(\.theme) private var theme
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            Capsule().fill(configuration.isOn ? theme.accent : theme.line).frame(width: 48, height: 28)
                .overlay(alignment: configuration.isOn ? .trailing : .leading) { Circle().fill(theme.sheet).frame(width: 22, height: 22).padding(3) }
                .animation(.easeOut(duration: 0.15), value: configuration.isOn)
        }
        .buttonStyle(.plain)
    }
}

/// A label above its field.
struct Labeled<Content: View>: View {
    @Environment(\.theme) private var theme
    let name: String
    @ViewBuilder let content: Content
    init(_ name: String, @ViewBuilder content: () -> Content) { self.name = name; self.content = content() }
    var body: some View {
        VStack(alignment: .leading, spacing: 6) { Text(name).font(.text(15)).foregroundStyle(theme.muted).lineLimit(1).accessibilityHidden(true); content }
    }
}

struct SectionTitle<Action: View>: View {
    @Environment(\.theme) private var theme
    let title: String
    let action: Action
    init(_ title: String, @ViewBuilder action: () -> Action = { EmptyView() }) { self.title = title; self.action = action() }
    var body: some View {
        HStack(spacing: 16) {
            Text(title).font(.heading(20)).foregroundStyle(theme.ink).accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            action
        }
        .frame(minHeight: 40).padding(.bottom, 4)
    }
}

/// Left to right, wrapping onto more lines, each line centered on its tallest item.
struct Flow: Layout {
    var spacing: CGFloat = 8
    var lineSpacing: CGFloat = 8
    private func lines(_ subviews: Subviews, _ width: CGFloat) -> [(items: [(Int, CGSize)], height: CGFloat, width: CGFloat)] {
        var all: [(items: [(Int, CGSize)], height: CGFloat, width: CGFloat)] = []
        for (i, v) in subviews.enumerated() {
            var size = v.sizeThatFits(.unspecified)
            if size.width > width { size = v.sizeThatFits(.init(width: width, height: nil)) }
            if let last = all.last, last.width + spacing + size.width <= width + 0.5 {
                all[all.count - 1].items.append((i, size)); all[all.count - 1].width += spacing + size.width
                all[all.count - 1].height = max(last.height, size.height)
            } else { all.append(([(i, size)], size.height, size.width)) }
        }
        return all
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let all = lines(subviews, proposal.width ?? .infinity)
        return CGSize(width: all.map(\.width).max() ?? 0, height: all.map(\.height).reduce(0, +) + lineSpacing * CGFloat(max(0, all.count - 1)))
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for line in lines(subviews, bounds.width) {
            var x = bounds.minX
            for (i, size) in line.items {
                subviews[i].place(at: CGPoint(x: x, y: y + (line.height - size.height) / 2), proposal: .init(size))
                x += size.width + spacing
            }
            y += line.height + lineSpacing
        }
    }
}
