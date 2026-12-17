# Handoff for the Mac session (iPhone, Mac, Apple Watch)

Goal: native Outpost on iPhone, Mac and Apple Watch, reusing the web app's rules
and its Firestore doc `users/{uid}/sync/state` (merge in `js/sync.js`). Everything
here is **unbuilt**: it was written on Linux with no Xcode. Expect small fixes.

Constraints: free Apple ID only (7-day re-sign, local notifications only, no APNs,
no CarPlay, no Sign in with Apple). Justin has no paid developer account.

## Architecture
- **iPhone**: Capacitor 7 shell (`ios-app/`) bundling the web app. All logic stays in JS.
- **Mac**: add the **Mac Catalyst** destination to the same App target (Xcode: target
  > General > Supported Destinations > + Mac Catalyst). Same code, free signing.
  Fallback if Catalyst misbehaves: "Designed for iPad" on Apple Silicon. A menu-bar
  quick-capture (SwiftUI) can come later.
- **Watch**: SwiftUI watch app (`native/watch/*.swift`). It never runs rules. The
  phone sends a snapshot (day, happiness, today's main quests) over WatchConnectivity;
  the watch sends `done` / `add` requests back; the phone applies them with the
  normal parser, save and sync. The watch only works while the phone is reachable
  or queued (`transferUserInfo`).

## Do in this order
1. `cd ios-app && npm install && npm run sync && npm run open`. Set Team to Justin's
   Apple ID, change the bundle id if Xcode says it is taken (`com.justin.outpost`),
   run on his iPhone. Confirm the web app loads. Commit any project fixes.
2. **Fix sign-in.** Google blocks OAuth in web views. Add `@capacitor-firebase/authentication`
   (native Google), register an iOS app in Firebase project `outpost-ec43d`
   (Justin does that in the console), add `GoogleService-Info.plist`, then in
   `js/store.js` use `signInWithCredential` when `Capacitor.isNativePlatform()`.
   Do not change web behavior. Firestore rules need no change.
3. **Alerts.** In `js/notify.js` use `@capacitor/local-notifications` when native:
   reschedule all upcoming alerts after every sync (iOS caps at 64 pending, so
   schedule the nearest 64). This replaces the closed-app push Justin wanted.
4. Bundle fonts (`index.html` loads Google Fonts) into `js/`/`css/` so it works offline.
   Also skip service-worker registration when native.
5. **Mac**: add the Catalyst destination, check layout at >=960px (desktop layout exists).
6. **Watch**: File > New > Target > Watch App. Add `native/watch/*.swift` (models to
   both targets), and `native/plugins/WatchBridgePlugin.swift` to the App target.
   In JS (new `js/native.js`, loaded only when native): after each `save`, call
   `WatchBridge.pushSnapshot({json})` with today's main quests; on `watchRequest`
   events apply `done` (existing complete function) and `add` (parser then add).
7. **Apple Calendar**: small EventKit Capacitor plugin (read events into the calendar
   view, write quests with times). Needs `NSCalendarsFullAccessUsageDescription`.
8. Later, paid account only: CarPlay map, push, Sign in with Apple.

## Rules for working in the repo
- The web app is the source of truth: change `js/`, then `npm run sync`. Never edit `www/`.
- Other threads edit the same repo; pull main first, keep native glue in new files
  (`js/native.js`) rather than rewriting shared ones, and run `npm test` at the root.
- Never commit the inbox key, bridge key or any `settings.inboxKey` value.
- Look: "Field manual" light design (see `css/field.css`). Native chrome should match.
