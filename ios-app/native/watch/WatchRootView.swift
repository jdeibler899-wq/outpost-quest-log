// Minimal watch UI: happiness, today's main quests (tap to complete), dictate to add.
import SwiftUI

struct WatchRootView: View {
    @StateObject var conn = WatchConnection()
    @State private var text = ""
    var body: some View {
        List {
            if let s = conn.snapshot {
                Text("Happiness \(s.happiness)").font(.headline)
                ForEach(s.quests) { q in
                    Button { conn.send(.init(kind: "done", id: q.id, text: nil)) } label: {
                        Label(q.title, systemImage: q.done ? "checkmark.circle.fill" : "circle")
                    }
                }
            } else { Text("Open Outpost on your iPhone to sync.") }
            // TextField on watchOS offers dictation.
            TextField("Add a quest", text: $text).onSubmit {
                conn.send(.init(kind: "add", id: nil, text: text)); text = ""
            }
        }
    }
}
