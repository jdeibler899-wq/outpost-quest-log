import SwiftUI

/// Lists for things that aren't quests: groceries, packing and the like.
struct ListsPage: View {
    @Environment(AppModel.self) private var model
    @Environment(\.theme) private var theme
    @Environment(\.wide) private var wide
    @State private var text = ""
    @State private var name = ""
    @State private var naming: Naming?
    @FocusState private var adding: Bool

    private enum Naming: Equatable { case new, rename(String) }

    var body: some View {
        let data = model.lists()
        VStack(alignment: .leading, spacing: 16) {
            if let list = data.lists.first(where: { $0.id == data.current }) {
                tabs(data)
                entryBox(list.id)
                items(data)
                actions(list, data)
            } else {
                HStack(spacing: 8) {
                    TextBox(name: "List name", text: $name, hint: "Groceries", submit: create)
                    Button("Create list", action: create).buttonStyle(OutpostButton(kind: .primary, height: 44)).fixedSize()
                }
            }
        }
        .alert(naming == .new ? "New list" : "Rename list", isPresented: Binding(get: { naming != nil }, set: { if !$0 { naming = nil } })) {
            TextField("Name", text: $name)
            Button(naming == .new ? "Create list" : "Rename list") {
                if case .rename(let id) = naming { model.renameList(id, name) } else { model.addList(name) }
                name = ""
            }
            Button("Cancel", role: .cancel) { name = "" }
        }
    }

    private func tabs(_ data: ListsData) -> some View {
        HStack(spacing: 12) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 0) {
                    ForEach(data.lists) { l in
                        let on = l.id == data.current
                        Button { model.listID = l.id } label: {
                            Text(l.name).font(.medium()).lineLimit(1).foregroundStyle(on ? theme.background : theme.muted)
                                .padding(.horizontal, 14).frame(minHeight: 34)
                                .background(on ? theme.ink : .clear, in: .rect(cornerRadius: 6)).contentShape(.rect)
                        }
                        .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
                .padding(3).background(theme.soft, in: .rect(cornerRadius: 8))
            }
            Button("New list") { name = ""; naming = .new }.buttonStyle(.soft).fixedSize()
        }
    }

    private func entryBox(_ list: String) -> some View {
        HStack(spacing: 8) {
            TextField("Item", text: $text, prompt: Text("Milk, eggs, bread").foregroundStyle(theme.muted))
                .textFieldStyle(.plain).labelsHidden().font(.text(wide ? 17 : 16)).focused($adding).focusEffectDisabled()
                .onSubmit { add(list) }
                .field(focused: adding, height: 48).onTapGesture { adding = true }
            Button("Add item") { add(list) }.buttonStyle(OutpostButton(kind: .primary, height: 48)).fixedSize()
        }
    }

    @ViewBuilder private func items(_ data: ListsData) -> some View {
        if data.items.isEmpty {
            Text("Nothing on this list").foregroundStyle(theme.muted).padding(.vertical, 12)
        } else {
            VStack(spacing: 0) {
                ForEach(Array(data.items.enumerated()), id: \.element.id) { i, item in
                    if i > 0 { Rule() }
                    HStack(spacing: 8) {
                        Button { model.toggleEntry(item.id) } label: {
                            HStack(spacing: 14) {
                                CheckSquare(done: item.done, empty: theme.muted)
                                Text(item.text).font(.medium()).strikethrough(item.done).foregroundStyle(item.done ? theme.muted : theme.ink)
                                    .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .frame(minHeight: 52).contentShape(.rect)
                        }
                        .buttonStyle(.plain).accessibilityAddTraits(item.done ? .isSelected : [])
                        Button { model.removeEntry(item.id) } label: {
                            Icon("close", size: 18).foregroundStyle(theme.muted).frame(width: 40, height: 40).contentShape(.rect)
                        }
                        .buttonStyle(.plain).accessibilityLabel("Delete \(item.text)").help("Delete")
                    }
                }
            }
        }
    }

    private func actions(_ list: ListsData.Named, _ data: ListsData) -> some View {
        let open = data.open.split(separator: "\n").map(String.init)
        return Flow {
            if !open.isEmpty {
                Button("Add to Reminders") { Task { await model.sendToReminders(list.name, open) } }.buttonStyle(.soft)
                ShareLink(item: data.open, subject: Text(list.name), preview: SharePreview(list.name)) { Text("Share list") }
                    .buttonStyle(.soft).help("Send to Notes, Messages and other apps")
            }
            if data.items.contains(where: \.done) { Button("Clear checked") { model.clearChecked(list.id) }.buttonStyle(.soft) }
            Button("Rename list") { name = list.name; naming = .rename(list.id) }.buttonStyle(.soft)
            Button("Delete list") { model.deleteList(list.id) }.buttonStyle(.danger)
        }
    }

    private func add(_ list: String) {
        guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { adding = true; return }
        model.addEntries(list, text)
        text = ""
        adding = true
    }
    private func create() {
        guard !name.trimmingCharacters(in: .whitespaces).isEmpty else { return }
        model.addList(name)
        name = ""
    }
}
