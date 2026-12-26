import Foundation

struct ServiceError: LocalizedError {
    var status: Int
    var code: String
    var errorDescription: String? { "\(status) \(code)" }
}

/// Firestore over its web API, which needs no outside library in the app.
struct Firestore {
    struct Document { var fields: [String: Any]; var version: String }

    private let session: URLSession
    private let database = "projects/\(AppConfig.firebaseProject)/databases/(default)/documents"
    private var base: String { "https://firestore.googleapis.com/v1/\(database)" }

    init(session: URLSession = .shared) { self.session = session }

    /// `only` limits which fields come back, to check the version cheaply.
    func get(_ path: String, token: String? = nil, only: [String] = []) async throws -> Document? {
        var url = URLComponents(string: "\(base)/\(path)")!
        url.queryItems = [URLQueryItem(name: "key", value: AppConfig.firebaseKey)] + only.map { URLQueryItem(name: "mask.fieldPaths", value: $0) }
        do { return document(try await send(URLRequest(url: url.url!), token: token)) }
        catch let e as ServiceError where e.status == 404 { return nil }
    }

    /// Write a document if it is still at `version` (nil: still missing). With
    /// `only`, other fields stay as they are.
    func set(_ path: String, _ fields: [String: Any], only: [String]? = nil, serverTime: String? = nil, over version: String?, token: String? = nil) async throws -> String {
        var write: [String: Any] = [
            "update": ["name": "\(database)/\(path)", "fields": fields.mapValues(Self.encode)],
            "currentDocument": version.map { ["updateTime": $0] } ?? ["exists": false],
        ]
        if let only { write["updateMask"] = ["fieldPaths": only] }
        if let serverTime { write["updateTransforms"] = [["fieldPath": serverTime, "setToServerValue": "REQUEST_TIME"]] }
        var request = URLRequest(url: URL(string: "\(base):commit?key=\(AppConfig.firebaseKey)")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["writes": [write]])
        do {
            let reply = try await send(request, token: token)
            let result = (reply["writeResults"] as? [[String: Any]])?.first
            guard let time = result?["updateTime"] as? String ?? reply["commitTime"] as? String else { throw ServiceError(status: 200, code: "no update time") }
            return time
        } catch let e as ServiceError where ["FAILED_PRECONDITION", "ABORTED", "ALREADY_EXISTS", "NOT_FOUND"].contains(e.code) { throw SyncConflict() }
    }

    private func send(_ request: URLRequest, token: String?) async throws -> [String: Any] {
        var request = request
        request.timeoutInterval = 20
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        return try await session.json(for: request)
    }

    private func document(_ reply: [String: Any]) -> Document? {
        guard let version = reply["updateTime"] as? String else { return nil }
        let fields = reply["fields"] as? [String: [String: Any]] ?? [:]
        return Document(fields: fields.mapValues(Self.decode), version: version)
    }

    // MARK: Firestore's typed JSON

    static func encode(_ value: Any) -> [String: Any] {
        switch value {
        case let v as String: return ["stringValue": v]
        case let v as NSNumber where CFGetTypeID(v) == CFBooleanGetTypeID(): return ["booleanValue": v.boolValue]
        case let v as NSNumber:
            let d = v.doubleValue
            return d == d.rounded() && abs(d) < 9e15 ? ["integerValue": String(Int64(d))] : ["doubleValue": d]
        case let v as [Any]: return ["arrayValue": ["values": v.map(encode)]]
        case let v as [String: Any]: return ["mapValue": ["fields": v.mapValues(encode)]]
        default: return ["nullValue": NSNull()]
        }
    }
    static func decode(_ value: [String: Any]) -> Any {
        if let v = value["stringValue"] ?? value["booleanValue"] ?? value["doubleValue"] ?? value["timestampValue"] ?? value["referenceValue"] { return v }
        if let v = value["integerValue"] { return (v as? String).flatMap { Int64($0) }.map { NSNumber(value: $0) } ?? v }
        if let v = value["arrayValue"] as? [String: Any] { return (v["values"] as? [[String: Any]] ?? []).map(decode) }
        if let v = value["mapValue"] as? [String: Any] { return (v["fields"] as? [String: [String: Any]] ?? [:]).mapValues(decode) }
        return NSNull()
    }
}

extension URLSession {
    func json(for request: URLRequest) async throws -> [String: Any] {
        let (data, response) = try await data(for: request)
        let reply = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let e = reply["error"] as? [String: Any]
            throw ServiceError(status: status, code: e?["status"] as? String ?? e?["message"] as? String ?? reply["error"] as? String ?? "")
        }
        return reply
    }
}

/// The document the website syncs: users/{uid}/sync/state (js/store.js).
@MainActor
final class FirestoreBackend: SyncBackend {
    let name = "firebase"
    private let account_: GoogleAccount
    private let store: Firestore

    init(account: GoogleAccount, store: Firestore = Firestore()) { account_ = account; self.store = store }

    func account() async throws -> String? { account_.user?.uid }

    private func path() throws -> String {
        guard let uid = account_.user?.uid else { throw GoogleAccount.SignedOut() }
        return "users/\(uid)/sync/state"
    }
    func version() async throws -> String? {
        try await store.get(try path(), token: try await account_.token(), only: ["savedAt"])?.version
    }
    func pull() async throws -> SyncCopy? {
        guard let doc = try await store.get(try path(), token: try await account_.token()) else { return nil }
        guard let json = doc.fields["json"] as? String else { throw ServiceError(status: 200, code: "The synced copy can’t be read") }
        return SyncCopy(json: json, version: doc.version)
    }
    func push(_ json: String, savedAt: Double, over version: String?) async throws -> String {
        try await store.set(try path(), ["json": json, "savedAt": savedAt, "schema": 1], serverTime: "updatedAt", over: version, token: try await account_.token())
    }
}
