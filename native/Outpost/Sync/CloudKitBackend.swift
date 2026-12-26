import CloudKit
import Foundation

/// iCloud sync, ready but off. It needs a paid Apple developer account; see
/// "iCloud" in native/README.md for the three steps that turn it on. It holds the
/// same text as Firestore, in the person's private iCloud database.
@MainActor
final class CloudKitBackend: SyncBackend {
    let name = "icloud"
    private let container: CKContainer
    private let id = CKRecord.ID(recordName: "state")
    private var record: CKRecord?

    /// Nil unless this build names a container: asking for one without the
    /// iCloud capability stops the app.
    init?() {
        guard let name = AppConfig.iCloudContainer else { return nil }
        container = CKContainer(identifier: name)
    }

    func account() async throws -> String? {
        guard try await container.accountStatus() == .available else { return nil }
        return try await container.userRecordID().recordName
    }

    private func fetch(_ keys: [String]?) async throws -> CKRecord? {
        let results = try await container.privateCloudDatabase.records(for: [id], desiredKeys: keys)
        do { return try results[id]?.get() } catch let e as CKError where e.code == .unknownItem { return nil }
    }
    func version() async throws -> String? { try await fetch([])?.recordChangeTag }

    func pull() async throws -> SyncCopy? {
        record = try await fetch(nil)
        guard let record, let version = record.recordChangeTag else { return nil }
        guard let url = (record["json"] as? CKAsset)?.fileURL else { throw ServiceError(status: 200, code: "The iCloud copy can’t be read") }
        return SyncCopy(json: try String(contentsOf: url, encoding: .utf8), version: version)
    }

    func push(_ json: String, savedAt: Double, over version: String?) async throws -> String {
        if record?.recordChangeTag != version { record = try await fetch(nil) }
        guard record?.recordChangeTag == version else { throw SyncConflict() }
        let next = record ?? CKRecord(recordType: "State", recordID: id)
        // an asset, because a record's own fields stop at 1 MB
        let file = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try json.write(to: file, atomically: true, encoding: .utf8)
        defer { try? FileManager.default.removeItem(at: file) }
        next["json"] = CKAsset(fileURL: file)
        next["savedAt"] = savedAt
        do {
            let (saved, _) = try await container.privateCloudDatabase.modifyRecords(saving: [next], deleting: [], savePolicy: .ifServerRecordUnchanged)
            guard let done = try saved[id]?.get(), let tag = done.recordChangeTag else { throw SyncConflict() }
            record = done
            return tag
        } catch let e as CKError where e.code == .serverRecordChanged {
            record = nil
            throw SyncConflict()
        }
    }
}
