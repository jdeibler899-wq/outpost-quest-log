import Foundation
import Observation

/// Claude from anywhere, with no Mac needed. A small server holds a copy of the
/// quests and the changes Claude asked for; this sends the copy, carries out
/// the changes and says how each one went.
@MainActor @Observable
final class Connector {
    struct Change: Codable {
        var id: String
        var at: Double
        var ops: [[String: OpValue]]
    }
    typealias Send = (URLRequest) async throws -> (Data, Int)
    /// Where this device's key for the server is kept.
    struct Key {
        var read: () -> String?
        var write: (String) -> Bool
        var delete: () -> Void
        static let keychain = Key(
            read: { Keychain.read("connector").flatMap { String(data: $0, encoding: .utf8) } },
            write: { Keychain.write("connector", Data($0.utf8)) },
            delete: { Keychain.delete("connector") })
    }

    private(set) var on = false
    private(set) var connecting = false
    private(set) var problem: String?

    @ObservationIgnored weak var model: AppModel?
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let server: URL
    @ObservationIgnored private let key: Key
    @ObservationIgnored private let send: Send
    @ObservationIgnored private var running = false
    @ObservationIgnored private var again = false
    #if os(macOS)
    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var awake: (any NSObjectProtocol)?
    #endif

    init(defaults: UserDefaults, server: URL? = nil, key: Key = .keychain, send: @escaping Send = Connector.web) {
        self.defaults = defaults
        self.server = server ?? AppConfig.connectorServer(defaults)
        self.key = key
        self.send = send
    }

    static func web(_ request: URLRequest) async throws -> (Data, Int) {
        let (data, response) = try await URLSession.shared.data(for: request)
        return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
    }

    func start() {
        on = defaults.bool(forKey: "connector") && key.read() != nil
        if on { keepChecking() }
    }

    /// The server's page signs in and hands back a code, which is traded for a
    /// key that only this device holds.
    func connect() async {
        guard !connecting, let model else { return }
        connecting = true
        defer { connecting = false }
        problem = nil
        let verifier = GoogleAccount.random()
        var page = URLComponents(url: server.appending(path: "pair"), resolvingAgainstBaseURL: false)!
        page.queryItems = [URLQueryItem(name: "challenge", value: GoogleAccount.challenge(verifier))]
        do {
            guard let back = try await model.account.open(page.url!, scheme: "outpost"),
                  let code = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "code" })?.value
            else { return }
            try await pair(code: code, verifier: verifier)
        } catch {
            problem = "Couldn’t connect Claude. Try again."
        }
    }

    func pair(code: String, verifier: String) async throws {
        let (data, status) = try await post("pair/token", ["code": code, "verifier": verifier])
        struct Reply: Decodable { var key: String }
        guard status == 200, let reply = try? JSONDecoder().decode(Reply.self, from: data), key.write(reply.key) else { throw URLError(.userAuthenticationRequired) }
        defaults.set(true, forKey: "connector")
        on = true
        problem = nil
        keepChecking()
        await sync()
    }

    func turnOff() async {
        let old = key.read()
        forget()
        problem = nil
        if let old { _ = try? await post("app/unlink", [String: String](), key: old) }
    }

    private func forget() {
        key.delete()
        defaults.set(false, forKey: "connector")
        on = false
        #if os(macOS)
        loop?.cancel()
        if let awake { ProcessInfo.processInfo.endActivity(awake) }
        loop = nil
        awake = nil
        #endif
    }

    /// iOS decides when a closed app runs. The Mac app can simply keep looking,
    /// also while its window is closed or hidden.
    private func keepChecking() {
        #if os(macOS)
        guard loop == nil else { return }
        awake = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Answering Claude")
        loop = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(20))
                await self?.model?.tick()
            }
        }
        #endif
    }

    /// One pass at a time; a call during a pass makes it go round once more.
    func sync() async {
        guard on else { return }
        if running { again = true; return }
        running = true
        defer { running = false }
        var results: [Any] = []
        for _ in 0..<4 {
            again = false
            guard let changes = await exchange(results) else { return }
            results = []
            if !changes.isEmpty, let model {
                // another device may have carried these out already
                await model.syncNow()
                guard on else { return }
                results = model.remoteApply(changes)
                await model.syncNow()
            }
            if results.isEmpty, !again { return }
        }
    }

    /// Send the copy and how the last changes went; get the changes now waiting.
    private func exchange(_ results: [Any]) async -> [Change]? {
        guard on, let key = key.read(), let copy = model?.connectorCopy() else { return nil }
        var device = defaults.string(forKey: "connector-device") ?? ""
        if device.isEmpty {
            device = UUID().uuidString
            defaults.set(device, forKey: "connector-device")
        }
        do {
            let snapshot = try JSONSerialization.jsonObject(with: Data(copy.snapshot.utf8))
            let (data, status) = try await post("app/sync", ["v": 1, "device": device, "savedAt": copy.savedAt, "snapshot": snapshot, "results": results], key: key)
            guard on else { return nil }
            if status == 401 {
                forget()
                problem = "Claude was disconnected. Turn it on again."
                return nil
            }
            struct Reply: Decodable { var changes: [Change] }
            guard status == 200 else { throw URLError(.badServerResponse) }
            let changes = try JSONDecoder().decode(Reply.self, from: data).changes
            problem = nil
            return changes
        } catch {
            if on { problem = "Can’t reach Claude. Trying again." }
            return nil
        }
    }

    private func post(_ path: String, _ body: Any, key: String? = nil) async throws -> (Data, Int) {
        var request = URLRequest(url: server.appending(path: path))
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let key { request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization") }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try await send(request)
    }
}

/// Whatever a change from Claude holds: text, true or false, nothing, or a list of text.
enum OpValue: Codable {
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
