import Foundation

/// The twice-daily email summary, drops/{key} (js/inbox.js). Archiving hides an
/// email here now; the next summary run archives it in Gmail.
@MainActor
struct Inbox {
    private static let local = "inbox-cleared"
    var store = Firestore()

    static var cleared: [String: String] { UserDefaults.standard.dictionary(forKey: local) as? [String: String] ?? [:] }

    func load(key: String) async throws -> String? {
        guard let doc = try await store.get("drops/\(key)") else { return nil }
        return String(decoding: try JSONSerialization.data(withJSONObject: doc.fields), as: UTF8.self)
    }

    static func remember(_ keys: [String]) { UserDefaults.standard.set(marked(cleared, keys), forKey: local) }

    func archive(_ keys: [String], key: String) async throws {
        for _ in 0..<4 {
            guard let doc = try await store.get("drops/\(key)") else { return }
            let next = Self.marked(doc.fields["cleared"] as? [String: String] ?? [:], keys)
            do { _ = try await store.set("drops/\(key)", ["cleared": next], only: ["cleared"], over: doc.version); return } catch is SyncConflict { continue }
        }
        throw SyncConflict()
    }

    /// Adds `keys`, and forgets ones older than two weeks.
    private static func marked(_ old: [String: String], _ keys: [String]) -> [String: String] {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let limit = Date.now.addingTimeInterval(-14 * 86400)
        var out = old.filter { f.date(from: $0.value).map { $0 > limit } ?? true }
        for k in keys { out[k] = f.string(from: .now) }
        return out
    }
}
