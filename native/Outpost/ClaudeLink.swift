#if os(macOS)
import Foundation

/// How Claude on this Mac reads and changes quests. Claude leaves a request in
/// the app's own folder, and the app answers beside it. Nothing listens on the
/// network, and macOS keeps other apps out of this folder unless allowed.
/// The other end is tools/outpost-claude.mjs.
@MainActor
final class ClaudeLink {
    private let folder: URL
    private weak var model: AppModel?
    private var loop: Task<Void, Never>?
    private var awake: (any NSObjectProtocol)?
    private var shown: String?

    init(folder: URL, model: AppModel) {
        self.folder = folder
        self.model = model
        for name in ["inbox", "outbox"] {
            try? FileManager.default.createDirectory(at: folder.appending(path: name), withIntermediateDirectories: true)
        }
        // keeps macOS from dozing the app while its window is hidden
        awake = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Answering Claude")
        loop = Task { [weak self] in
            while !Task.isCancelled {
                self?.answer()
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    func stop() {
        loop?.cancel()
        if let awake { ProcessInfo.processInfo.endActivity(awake) }
        awake = nil
        // nothing left behind to read once Claude is turned off
        try? FileManager.default.removeItem(at: folder)
    }

    private struct Request: Decodable { var ops: [[String: Value]] }

    /// Whatever a change holds: text, true or false, nothing, or a list of text.
    enum Value: Codable {
        case text(String), flag(Bool), list([String]), none
        init(from decoder: any Decoder) throws {
            let c = try decoder.singleValueContainer()
            if c.decodeNil() { self = .none }
            else if let v = try? c.decode(Bool.self) { self = .flag(v) }
            else if let v = try? c.decode([String].self) { self = .list(v) }
            else { self = .text(try c.decode(String.self)) }
        }
        func encode(to encoder: any Encoder) throws {
            var c = encoder.singleValueContainer()
            switch self {
            case .text(let v): try c.encode(v)
            case .flag(let v): try c.encode(v)
            case .list(let v): try c.encode(v)
            case .none: try c.encodeNil()
            }
        }
    }

    func answer() {
        guard let model else { return }
        let inbox = folder.appending(path: "inbox")
        let waiting = (try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil)) ?? []
        for file in waiting.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) where file.pathExtension == "json" {
            guard let data = try? Data(contentsOf: file) else { continue }
            // taken before it is carried out, so it can't run twice
            guard (try? FileManager.default.removeItem(at: file)) != nil else { continue }
            let reply = (try? JSONDecoder().decode(Request.self, from: data)).flatMap { model.claudeApply($0.ops) }
                ?? #"{"error":"Outpost couldn’t read that request"}"#
            try? Data(reply.utf8).write(to: folder.appending(path: "outbox/\(file.lastPathComponent)"), options: .atomic)
        }
        if let now = model.claudeSnapshot(), now != shown || !FileManager.default.fileExists(atPath: folder.appending(path: "quests.json").path) {
            try? Data(now.utf8).write(to: folder.appending(path: "quests.json"), options: .atomic)
            shown = now
        }
    }
}
#endif
