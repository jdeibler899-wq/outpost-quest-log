// Shared by the iPhone plugin and the Watch app (add to both targets).
// The phone owns all game logic; the watch only shows a snapshot and sends requests.
import Foundation

struct WatchQuest: Codable, Identifiable { let id: String; let title: String; let time: String?; let done: Bool }
struct WatchSnapshot: Codable { let day: String; let happiness: Int; let quests: [WatchQuest] }
// A request from the watch. kind: "done" (id) or "add" (text, parsed by js/parser.js on the phone).
struct WatchRequest: Codable { let kind: String; let id: String?; let text: String? }
