// Watch side: receives snapshots, sends requests. Unbuilt sketch, finish in Xcode.
import WatchConnectivity
import Combine

final class WatchConnection: NSObject, ObservableObject, WCSessionDelegate {
    @Published var snapshot: WatchSnapshot?
    override init() { super.init(); WCSession.default.delegate = self; WCSession.default.activate() }

    func send(_ r: WatchRequest) {
        guard let data = try? JSONEncoder().encode(r) else { return }
        // transferUserInfo is queued, so a request made offline still arrives.
        WCSession.default.transferUserInfo(["request": data])
    }
    func session(_ s: WCSession, activationDidCompleteWith st: WCSessionActivationState, error: Error?) {}
    func session(_ s: WCSession, didReceiveApplicationContext ctx: [String: Any]) {
        guard let d = ctx["snapshot"] as? Data, let snap = try? JSONDecoder().decode(WatchSnapshot.self, from: d) else { return }
        DispatchQueue.main.async { self.snapshot = snap }
    }
}
