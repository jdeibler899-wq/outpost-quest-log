import AuthenticationServices
import CryptoKit
import Foundation
import Observation
import Security

/// Google sign-in to the website's Firebase project, so this device gets the
/// same user id and the same data. Uses the system sign-in window and PKCE.
@MainActor @Observable
final class GoogleAccount: NSObject {
    struct User: Codable, Equatable { var uid: String; var email: String; var refresh: String }
    struct SignedOut: LocalizedError { var errorDescription: String? { "Sign in with Google again" } }
    struct NotSetUp: LocalizedError { var errorDescription: String? { "Google sign-in isn’t set up in this build yet" } }

    private(set) var user: User?
    private(set) var expired = false
    @ObservationIgnored private var access: (token: String, until: Date)?
    @ObservationIgnored private var window: ASWebAuthenticationSession?
    private static let item = "google-account"

    override init() {
        super.init()
        user = Keychain.read(Self.item).flatMap { try? JSONDecoder().decode(User.self, from: $0) }
    }

    /// Returns false when the person closed the window.
    func signIn() async throws -> Bool {
        guard let client = AppConfig.googleClientID else { throw NotSetUp() }
        let scheme = client.split(separator: ".").reversed().joined(separator: ".")
        let redirect = "\(scheme):/oauth2redirect", verifier = Self.random(), state = Self.random(), nonce = Self.random()
        var url = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        url.queryItems = [
            "client_id": client, "redirect_uri": redirect, "response_type": "code", "scope": "openid email profile",
            "code_challenge": Self.base64url(Data(SHA256.hash(data: Data(verifier.utf8)))), "code_challenge_method": "S256",
            "state": state, "nonce": nonce, "prompt": "select_account",
        ].map { URLQueryItem(name: $0.key, value: $0.value) }

        guard let back = try await open(url.url!, scheme: scheme) else { return false }
        let reply = Dictionary((URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
        if reply["error"] == "access_denied" { return false }
        guard reply["state"] == state, let code = reply["code"] else { throw SignedOut() }

        let google = try await post("https://oauth2.googleapis.com/token", form: ["client_id": client, "code": code, "code_verifier": verifier, "grant_type": "authorization_code", "redirect_uri": redirect])
        guard let idToken = google["id_token"] as? String, Self.claims(idToken)["nonce"] as? String == nonce else { throw SignedOut() }

        var request = URLRequest(url: URL(string: "https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=\(AppConfig.firebaseKey)")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["postBody": "id_token=\(idToken)&providerId=google.com", "requestUri": "http://localhost", "returnSecureToken": true])
        let fire = try await URLSession.shared.json(for: request)
        guard let uid = fire["localId"] as? String, let refresh = fire["refreshToken"] as? String, let token = fire["idToken"] as? String else { throw SignedOut() }
        let user = User(uid: uid, email: fire["email"] as? String ?? "", refresh: refresh)
        guard Keychain.write(Self.item, try JSONEncoder().encode(user)) else { throw ServiceError(status: 0, code: "Couldn’t save the sign-in on this device") }
        access = (token, .now + 55 * 60)
        self.user = user
        expired = false
        return true
    }

    func signOut() {
        Keychain.delete(Self.item)
        user = nil; access = nil; expired = false
    }

    /// A Firebase token, renewed when it is about to run out.
    func token() async throws -> String {
        guard let user, !expired else { throw SignedOut() }
        if let access, access.until > .now { return access.token }
        do {
            let r = try await post("https://securetoken.googleapis.com/v1/token?key=\(AppConfig.firebaseKey)", form: ["grant_type": "refresh_token", "refresh_token": user.refresh])
            guard let token = r["id_token"] as? String else { throw SignedOut() }
            if let next = r["refresh_token"] as? String, next != user.refresh, self.user == user {
                self.user?.refresh = next
                if let saved = self.user, let data = try? JSONEncoder().encode(saved) { Keychain.write(Self.item, data) }
            }
            access = (token, .now + 55 * 60)
            return token
        } catch let e as ServiceError where e.status == 400 || e.status == 403 {
            expired = true
            throw SignedOut()
        }
    }

    func open(_ url: URL, scheme: String) async throws -> URL? {
        try await withCheckedThrowingContinuation { done in
            let session = ASWebAuthenticationSession(url: url, callback: .customScheme(scheme)) { back, error in
                if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin { done.resume(returning: nil) }
                else if let error { done.resume(throwing: error) }
                else { done.resume(returning: back) }
            }
            session.presentationContextProvider = self
            window = session
            session.start()
        }
    }

    private func post(_ url: String, form: [String: String]) async throws -> [String: Any] {
        var allowed = CharacterSet.alphanumerics; allowed.insert(charactersIn: "-._~")
        var request = URLRequest(url: URL(string: url)!)
        request.httpMethod = "POST"
        request.timeoutInterval = 20
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(form.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: allowed)!)" }.joined(separator: "&").utf8)
        return try await URLSession.shared.json(for: request)
    }

    static func random() -> String { base64url(Data((0..<32).map { _ in UInt8.random(in: .min ... .max) })) }
    /// The PKCE challenge that goes with a `random()` verifier.
    static func challenge(_ verifier: String) -> String { base64url(Data(SHA256.hash(data: Data(verifier.utf8)))) }
    private static func base64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    private static func claims(_ jwt: String) -> [String: Any] {
        let parts = jwt.split(separator: ".")
        guard parts.count > 1 else { return [:] }
        var body = parts[1].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while body.count % 4 != 0 { body += "=" }
        return Data(base64Encoded: body).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
    }
}

extension GoogleAccount: ASWebAuthenticationPresentationContextProviding {
    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            #if os(iOS)
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? ASPresentationAnchor()
            #else
            return NSApp.keyWindow ?? NSApp.windows.first ?? ASPresentationAnchor()
            #endif
        }
    }
}

enum Keychain {
    private static func query(_ account: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: "com.jdeibler.outpost", kSecAttrAccount: account]
    }
    static func read(_ account: String) -> Data? {
        var out: CFTypeRef?
        let q = query(account).merging([kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]) { $1 }
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }
    @discardableResult
    static func write(_ account: String, _ data: Data) -> Bool {
        delete(account)
        // readable after the first unlock, so a background refresh can sync
        let q = query(account).merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }
    static func delete(_ account: String) { SecItemDelete(query(account) as CFDictionary) }
}
