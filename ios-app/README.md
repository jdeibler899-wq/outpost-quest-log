# Outpost for iPhone (groundwork)

A Capacitor shell around the existing web app. The app code is **not forked**:
`npm run web` copies the repo's `index.html`, `css/` and `js/` into `www/`, and
Capacitor bundles that. Game rules (`js/game.js`), the sorter (`js/parser.js`),
repeats, and the Firestore merge (`js/sync.js`, doc `users/{uid}/sync/state`)
are the same files the website uses, so the phone and the site can't drift.

## Why Capacitor (not SwiftUI) for the phone app
- Reuses every rule and merge function as-is. A SwiftUI rewrite would mean
  porting and keeping two copies of the rules in step.
- Works with a free Apple ID (7-day re-sign from a Mac).
- Native things we need are small plugins: local notifications, EventKit.

## Free-account limits (no $99 program)
- Re-install every 7 days from the Mac (Xcode, Run). Max 3 sideloaded apps.
- **Local** notifications work (closed app included). **Remote push (APNs) does not**,
  so alerts are scheduled on-device from the quest data each time the app syncs.
- Sign in with Apple, CarPlay, TestFlight, iCloud/CloudKit: paid account only.

See HANDOFF.md for the ordered plan (iPhone, Mac, Watch).

## Known work before it's usable
1. **Google sign-in.** Google blocks OAuth inside an embedded web view, so the
   website's popup/redirect flow will not work here. Plan: native Google
   Sign-In via `@capacitor-firebase/authentication`, then `signInWithCredential`
   in `js/store.js`. Needs an iOS app registered in the Firebase project
   (`com.justin.outpost`) and its `GoogleService-Info.plist`.
2. **Alerts.** Map `js/notify.js` to `@capacitor/local-notifications` (already
   installed) when running natively.
3. **Apple Calendar.** A small EventKit plugin (Swift) to read and write events.
4. **Fonts.** `index.html` loads Google Fonts; bundle them for offline use.
5. **Apple Watch** (later): a SwiftUI watch target that talks to the phone app
   over WatchConnectivity, so the watch never needs its own copy of the rules.
6. **CarPlay map** needs the paid account's CarPlay entitlement.

## Build (needs a Mac with Xcode 16+)
```
cd ios-app
npm install
npm run sync      # copy web app + cap sync
npm run open      # opens Xcode; pick your iPhone, set Team to your Apple ID, Run
```
`ios/` was generated on Linux, so CocoaPods/SPM resolution has not been run yet.
