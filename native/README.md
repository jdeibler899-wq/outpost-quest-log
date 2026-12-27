# Outpost for iPhone and Mac

One SwiftUI app for both. It looks like the website and follows the same rules,
because it runs the website's own code for them.

## How it fits together

| Part | Where |
|---|---|
| Rules: scoring, repeats, sorting typed text, undo, merging devices | `core/core.js`, built from the modules in `js/` and run inside the app |
| Look: colors, type, buttons, fields | `Outpost/Style.swift` and `Outpost/Theme.swift`, matching `css/app.css` and `css/themes.css` |
| Pages | `Outpost/Views/` |
| Alerts | `Outpost/Alerts.swift` |
| Sync | `Outpost/Sync/` |

After changing anything in `js/`, `css/themes.css` or `core/`, run
`npm run build:native`. `npm test` fails if you forget. A change to
`css/app.css` has to be repeated in the Swift files by hand.

The fonts are Inter and Space Grotesk, under the SIL Open Font License. The
licenses are next to them in `Outpost/Resources/Fonts/`.

## Run it

Open `Outpost.xcodeproj` in Xcode.

**Mac:** pick **My Mac** and press Run.

**iPhone:**

1. In Xcode, Settings, Accounts, add your Apple ID.
2. Select the Outpost target, Signing & Capabilities, and check the team is selected.
3. Connect the iPhone, pick it at the top of the window, and press Run.
4. The first time, the iPhone asks for Developer Mode (Settings, Privacy & Security) and for trust (Settings, General, VPN & Device Management).

## Alerts

They are scheduled on the device ahead of time, so they arrive with the app
closed. An iPhone holds 64 at once, so the app keeps the soonest 56 scheduled
and adds more each time it opens or refreshes in the background. Each alert can
finish the quest, remind you again in 10 minutes, or move it to tomorrow.

## Lists and Reminders

Add to Reminders copies the open items of a list into a Reminders list with the
same name and skips ones already there. Notes has no way for an app to write to
it, so use Share list and pick Notes.

## Google sign-in

Sync uses the same Firebase data as the website. It needs one ID, once:

1. In the [Firebase console](https://console.firebase.google.com), open the `outpost` project, Project settings, Your apps, Add app, iOS. The bundle ID is `com.jdeibler.outpost`.
2. Download `GoogleService-Info.plist` and copy the value of `CLIENT_ID`.
3. In Xcode, select the Outpost project, Build Settings, and paste it as `OUTPOST_GOOGLE_CLIENT_ID`.

Until then everything works on the one device, and Settings, Restore backup
brings in a backup from the website.

## iCloud

On. The apps keep a copy of the quest log in your private iCloud database
(container `iCloud.com.jdeibler.outpost`), as well as in Firebase once you sign
in. Both are merged quest by quest, so the same quest is never listed twice.

TestFlight and App Store builds use CloudKit's Production environment. After the
record type changes, open [CloudKit Console](https://icloud.developer.apple.com),
pick the container, and press **Deploy Schema Changes**.

## TestFlight

Both apps share one App Store Connect record with the bundle ID
`com.jdeibler.outpost`. Archive for iOS and for macOS, then upload each. Raise
`CURRENT_PROJECT_VERSION` for every new upload.

## Only on the website for now

Google Calendar, attached files, sounds, the voice button, and
calendar file import and export. Quests that use them keep them when the apps sync.

## Claude

In Settings on iPhone or Mac, turn on **Claude** and sign in with GitHub. Claude
on any device can then read and change quests through the Outpost connector. The
apps send changes to it and fetch Claude's while open, and iPhone also checks in
the background when iOS allows. The key is kept in the keychain; turning the
setting off unlinks the device. The server is in `server/` on its own branch.

In the Mac app, Settings also has **Claude on this Mac**. Claude on the same Mac can then
read and change quests and lists with `tools/outpost-claude.mjs` (`read`,
`change`, or `mcp` for Claude apps). The app has to be running; the script
opens it. Nothing listens on the network.

Claude can also put things on the **Suggested** list, on Today, for you to keep
or dismiss: the change `{"op":"suggest","title":…}`, with `type`, `date`,
`time`, `notes`, `link` and `source` if known. The same `source` is never
suggested twice.

If Claude says macOS blocked it from reading Outpost's folder, open System
Settings, Privacy & Security, Full Disk Access, and turn on the program the
message names.
