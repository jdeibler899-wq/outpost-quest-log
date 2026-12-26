import Foundation
import JavaScriptCore

/// Runs the website's own rules (Resources/core.js, built from js/ and
/// native/core/). Values go in and out as JSON, so nothing here knows the rules.
@MainActor
final class Core {
    struct Failure: LocalizedError {
        let errorDescription: String?
    }

    private let context: JSContext
    private let caller: JSValue
    private var thrown: String?

    init(bundle: Bundle = .main) throws {
        guard let context = JSContext(),
              let url = bundle.url(forResource: "core", withExtension: "js") else { throw Failure(errorDescription: "core.js is missing") }
        self.context = context
        context.evaluateScript(try String(contentsOf: url, encoding: .utf8), withSourceURL: url)
        guard let caller = context.evaluateScript("(name, args) => JSON.stringify(Outpost[name](...JSON.parse(args)) ?? null)"), context.exception == nil else {
            throw Failure(errorDescription: context.exception?.toString() ?? "core.js did not start")
        }
        self.caller = caller
        context.exceptionHandler = { [weak self] _, error in
            MainActor.assumeIsolated { self?.thrown = error?.toString() ?? "unknown error" }
        }
    }

    func call<T: Decodable>(_ name: String, _ args: (any Encodable)?..., as type: T.Type = T.self) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(raw(name, args).utf8))
    }

    /// The JSON text of the result, for values Swift only passes along.
    func raw(_ name: String, _ args: [(any Encodable)?]) throws -> String {
        let json = try args.map { arg -> String in
            guard let arg else { return "null" }
            return String(decoding: try JSONEncoder().encode(arg), as: UTF8.self)
        }
        thrown = nil
        let result = caller.call(withArguments: [name, "[\(json.joined(separator: ","))]"])
        if let thrown { throw Failure(errorDescription: "\(name): \(thrown)") }
        guard let text = result?.toString() else { throw Failure(errorDescription: "\(name): no result") }
        return text
    }
}
