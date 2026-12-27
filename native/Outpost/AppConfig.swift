import Foundation
#if os(macOS)
import Security
#endif

/// Settings that belong to this build. The Firebase values are the same public
/// ones the website uses (js/firebase-config.js): sign-in and firestore.rules
/// protect the data, not these.
enum AppConfig {
    static let firebaseKey = "AIzaSyDnEyAbGmCZeuS0zq8jqWAIZUBoZvb5N44"
    static let firebaseProject = "outpost-ec43d"

    /// The iOS client ID from Firebase (native/README.md, "Google sign-in").
    static let googleClientID = info("OutpostGoogleClientID")

    /// iCloud needs a paid Apple developer account. Until OUTPOST_ICLOUD_CONTAINER
    /// is set in the project, iCloud stays off and out of sight.
    static let iCloudContainer = entitledToICloud ? info("OutpostICloudContainer") : nil

    /// A Mac copy built without signing has no iCloud entitlement, and CloudKit
    /// crashes it on launch.
    private static var entitledToICloud: Bool {
        #if os(macOS)
        guard let task = SecTaskCreateFromSelf(nil) else { return false }
        return SecTaskCopyValueForEntitlement(task, "com.apple.developer.icloud-services" as CFString, nil) != nil
        #else
        return true
        #endif
    }

    /// The server behind "Claude" in Settings (Connector.swift).
    static func connectorServer(_ defaults: UserDefaults) -> URL {
        #if DEBUG
        if let local = defaults.string(forKey: "connector-server").flatMap(URL.init(string:)) { return local }
        #endif
        return URL(string: "https://outpost-connector.outpost-connector.workers.dev")!
    }

    static let refreshTask = "com.jdeibler.outpost.refresh"

    private static func info(_ key: String) -> String? {
        let value = Bundle.main.object(forInfoDictionaryKey: key) as? String
        return value?.isEmpty == false ? value : nil
    }
}
