import Foundation

/// A place that keeps one copy of the quest log for every device: Firestore
/// today, iCloud later. A backend only stores text. Merging is always done by
/// the shared core, so each one follows the same rules as the website.
@MainActor
protocol SyncBackend: AnyObject {
    var name: String { get }
    /// Which account the copy belongs to, or nil when signed out.
    func account() async throws -> String?
    /// The version of the stored copy, or nil when there is none.
    func version() async throws -> String?
    func pull() async throws -> SyncCopy?
    /// Store `json` if the stored copy is still at `version` (nil: still missing).
    /// Throws SyncConflict when another device saved first.
    func push(_ json: String, savedAt: Double, over version: String?) async throws -> String
}

struct SyncCopy: Equatable { var json: String; var version: String }
struct SyncConflict: Error {}

/// What the engine needs from the app.
@MainActor
protocol SyncClient: AnyObject {
    func currentCopy() -> (json: String, savedAt: Double)
    /// Merge a stored copy in. `first`: this device has not synced with the account before.
    func take(_ json: String, first: Bool) throws
    func matches(_ json: String) -> Bool
}

/// Keeps this device and each backend the same. With two backends on, a change
/// that arrives from one is merged here and then sent to the other.
@MainActor
final class SyncEngine {
    let backends: [any SyncBackend]
    weak var client: (any SyncClient)?
    private let defaults: UserDefaults
    private var last: [String: SyncCopy] = [:]
    private var running: Task<Bool, Never>?
    private(set) var problem: Error?

    init(backends: [any SyncBackend], defaults: UserDefaults = .standard) {
        self.backends = backends
        self.defaults = defaults
    }

    /// Forget what was last seen, after signing in or out.
    func restart() { last = [:]; problem = nil }

    /// True when every signed-in backend is up to date.
    @discardableResult
    func sync() async -> Bool {
        if let running { return await running.value }
        let task = Task {
            var fine = true
            problem = nil
            for backend in backends {
                do { try await sync(backend) } catch { fine = false; problem = error }
            }
            running = nil
            return fine
        }
        running = task
        return await task.value
    }

    private func sync(_ backend: any SyncBackend) async throws {
        guard let account = try await backend.account(), let client else { return }
        let key = "\(backend.name):\(account)", linked = "sync-linked-\(key)"
        for _ in 0..<6 {
            let version = try await backend.version()
            if version == nil { last[key] = nil }
            if let version, last[key]?.version != version {
                guard let copy = try await backend.pull() else { continue }
                try client.take(copy.json, first: !defaults.bool(forKey: linked))
                last[key] = copy
            }
            if last[key] != nil { defaults.set(true, forKey: linked) }
            if let known = last[key], client.matches(known.json) { return }
            let mine = client.currentCopy()
            do {
                let saved = try await backend.push(mine.json, savedAt: mine.savedAt, over: last[key]?.version)
                last[key] = SyncCopy(json: mine.json, version: saved)
                defaults.set(true, forKey: linked)
                if client.matches(mine.json) { return }   // otherwise it changed while sending
            } catch is SyncConflict { last[key] = nil }
        }
        throw SyncConflict()
    }
}
