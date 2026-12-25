// Capacitor plugin on the phone. JS calls WatchBridge.pushSnapshot({json}) after
// each save; requests from the watch come back as the "watchRequest" event and
// JS applies them through the normal parser + save + sync path (js/app.js).
// Unbuilt sketch. Register it in the App target and add WatchModels.swift there.
import Capacitor
import WatchConnectivity

@objc(WatchBridgePlugin)
public class WatchBridgePlugin: CAPPlugin, CAPBridgedPlugin, WCSessionDelegate {
    public let identifier = "WatchBridgePlugin"
    public let jsName = "WatchBridge"
    public let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "pushSnapshot", returnType: CAPPluginReturnPromise)]

    public override func load() { WCSession.default.delegate = self; WCSession.default.activate() }

    @objc func pushSnapshot(_ call: CAPPluginCall) {
        guard let json = call.getString("json"), let data = json.data(using: .utf8) else { return call.reject("json required") }
        try? WCSession.default.updateApplicationContext(["snapshot": data])
        call.resolve()
    }
    public func session(_ s: WCSession, didReceiveUserInfo info: [String: Any] = [:]) {
        guard let d = info["request"] as? Data, let str = String(data: d, encoding: .utf8) else { return }
        notifyListeners("watchRequest", data: ["json": str])
    }
    public func session(_ s: WCSession, activationDidCompleteWith st: WCSessionActivationState, error: Error?) {}
    public func sessionDidBecomeInactive(_ s: WCSession) {}
    public func sessionDidDeactivate(_ s: WCSession) { s.activate() }
}
