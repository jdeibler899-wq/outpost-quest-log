# Outpost quest log: web app v0.17

A quest log for daily life: to-dos, reminders and calendar events in one list,
with habits and a light game on top. The iPhone and Mac apps in
[native/](native/README.md) use the same rules. An Apple Watch app is planned.

It works without an account or a server. Sign in to sync between devices.

## Pages

| Page | What it does |
|---|---|
| **Today** | One list in time order: late, today (the next quest is the large row), habits, email, and quests with no date. Click a quest to edit it in place. The add box sorts what you type or say; separate several quests with commas or lines |
| **Upcoming** | Dated quests in the next 60 days, grouped by day. A repeating quest shows only its next time |
| **Calendar** | Day, 3 days, Week (today and the six days after) and Month. Blocks sit at their hour; click an empty spot to add a quest there. Late and undated quests sit beside the grid |
| **Lists** | Groceries and other checklists. Share or copy a list to send it to another app; the iPhone and Mac apps can also add it to Apple Reminders |
| **Progress** | Happiness, level, threat, scrip and the bonus quest, the habit builder, repeating quests, and "Copy week for Claude" |
| **Settings** | Twelve color themes, alerts, the time the day ends, sound, vibration, area names, accounts, backup |

- The page, calendar view, day and "Show finished" are in the address, for example `#calendar?view=week&day=2026-12-26`. The old `#stat`, `#add`, `#cal`, `#data` and `#setup` links still work.
- Main quests are red and side quests are blue everywhere, as in Google Calendar.
- Right-click or long-press a quest to move, duplicate, change or delete it. Swipe right on a phone to finish it.
- Keys: 1 to 6 switch pages, N or / starts a quest, Ctrl/Cmd+Z undoes.

## Design rules

- `css/themes.css` holds only color variables, one block per theme, with body text at 4.5:1 contrast or better. `css/app.css` holds the layout and never names a color.
- One filled button per page, one label per field, extra explanations in tooltips, no all caps, no colored edges, no glows.
- Quest type is the only thing color stands for.

## Sync across devices (Firebase, free plan)

Data is always saved on the device first, so the app works offline. When you
sign in, it also syncs to your own Firestore document
(`users/{your id}/sync/state`). Two devices merge record by record: the newer
edit of an item wins, deletions stick, and log entries are combined
(`js/sync.js`, tested in `tests/sync.test.js`). The iPhone and Mac apps
read and write the same document with the same rules.

One-time setup (about 5 minutes, free Spark plan, no card needed):

1. Go to https://console.firebase.google.com, **Create a project** (name it `outpost`; Analytics can be off).
2. **Build → Authentication → Get started → Sign-in method → Google → Enable → Save.**
3. **Authentication → Settings → Authorized domains → Add domain:** `jdeibler899-wq.github.io`.
4. **Build → Firestore Database → Create database**, production mode, any US location. Then the **Rules** tab: paste the contents of `firestore.rules` and **Publish**.
5. **Project settings (gear) → Your apps → Web (`</>`)**, nickname `Outpost web`, no Hosting. Copy the `firebaseConfig` block it shows into `js/firebase-config.js` (or paste it in the app under Settings, Accounts).
6. Open the app, Settings → **Sign in with Google**. Do the same on each device.

The config is not a secret; the sign-in and rules protect the data.

`js/vendor/firebase.js` is a local bundle of the Firebase SDK (so the app loads
no outside scripts). Rebuild it with `npm install && npm run build:firebase`.

## Claude access (read and update from Claude)

Settings → Turn on Claude access. The app makes a long random key and keeps a
private copy of the quest log at `bridge/{key}` in Firestore (rules in
`firestore.rules`). Paste the copied key line to Claude once.

- Claude reads: open quests, ones finished in the last 30 days, repeats,
  habits, stats, regions, happiness history and recent log lines.
- Left out: the email summary, keys, alert settings, exact map pins, anything
  finished more than 30 days ago. The real data (`users/{uid}`) stays locked to
  Google sign-in.
- Claude can add, change (title, type, region, date, time, notes, place) or
  finish quests. It can't delete. Requests are checked in `js/claude.js` and
  applied the next time the app is open on any device, with an Undo toast.
- Turn off deletes the copy; New key cuts off the old key.

Claude's side: `tools/outpost.mjs read | add | update | done | status`
(key in `OUTPOST_CLAUDE_KEY`; behind a proxy add `NODE_USE_ENV_PROXY=1`).

## Scoring rules (all in `js/game.js`, `RULES`)

- Main quest: +40 XP, +25 scrip, +2 happiness, threat -5.
- Side quest: +15 XP, +10 scrip, +1 happiness.
- Bonus quest (one undated side quest offered each day, must be accepted, leaves at day end): +25 XP, +15 scrip, +2 happiness, threat -3.
- Event or reminder checked off: +5 XP. Habit check-in: +10 XP, +1 happiness.
- At day end (4 AM by default), each unfinished main quest due that day costs happiness: 5 for the first, plus 2 for each day in a row that had a miss, up to 15. Each also adds 20 threat. Finishing it late still pays half.
- A day with no misses and at least one main quest done: +1 happiness.
- Threat at 100 means a raid: -15 happiness, lose a quarter of your scrip, threat resets to 0.
- Fortify: spend 50 scrip for -20 threat.
- Perks: check a habit in on 21 days (not necessarily in a row) to earn it.
- Level n needs 100 × n XP to reach level n+1.

## Sorting rules (all in `js/parser.js`)

- Splits on commas, new lines, semicolons and "then".
- Dates: today, tonight, tomorrow, weekdays ("thurs", "next fri"), "next week", "in 3 days", 12/24, "dec 24", "24th of december".
- Times: 3pm, 3:30 pm, 15:00, noon, "at 5" (1 to 7 read as PM), a bare number after a weekday ("by fri 5"), morning / afternoon / evening (guessed, flagged).
- Type: "by / due / before", "asap", or a trailing "!" makes a **main quest**. "maybe, someday, look into, research" makes a **side quest**. Appointment words (dentist, meeting, lunch, class...) with a time make an **event**. Verbs like call, text, buy, book, renew make a **reminder**. Task verbs (send, finish, pay, grade...) with a date make a main quest, without a date a side quest. Anything else goes to **needs review**.
- Region: keyword lists for work, home, health, people and self.
- Default times: main quests due 5:00 PM, reminders at 9:00 AM. Both are flagged so you can change them.

## Run it

```
npm test          # tests of the sorter, game rules, calendars, sync, undo and Claude access
npm start         # serves the app at http://localhost:8080
```

## Install on your phone's home screen

The home-screen install and offline mode need the folder hosted over HTTPS.
Free options: GitHub Pages, Netlify Drop (drag the folder in) or Cloudflare
Pages. Then open the address on the phone:

- iPhone (Safari): Share → Add to Home Screen.
- Android (Chrome): menu → Install app.

Data is saved in that browser. Use Settings → Download backup to move it.

## Files

```
index.html             the four pages
css/app.css            layout and components
css/themes.css         color themes
js/app.js              pages, editor, settings, import/export
js/planner.js          calendar views and where blocks sit
js/logos.js            brand logos and line icons
js/feel.js             sound, vibration, rank names
js/game.js             scoring and day-end rules (reused by iPhone/Watch later)
js/parser.js           on-device quick-capture sorter
js/dates.js            local date helpers and the 4 AM day
js/store.js            saving
js/ics.js              calendar file export and import
js/sync.js             merge rules for syncing between devices
js/firebase-config.js  your Firebase web config
js/vendor/firebase.js  bundled Firebase SDK
firestore.rules        database rules: each person sees only their own data
sw.js, manifest.webmanifest, icon*  installable app pieces
tests/rules.test.js    tests
```

## Next steps

1. Live two-way Google Calendar sync (needs a Google Cloud OAuth client ID for your hosted address).
2. Optional "sort with Claude" button using your own API key, only when you press it.
3. Native iPhone app with Apple Calendar and Reminders sync.
4. Apple Watch: today's main quests, voice capture, happiness number.

## v0.17: one list, a day planner and a page for progress
- Today, Calendar, Progress and Settings replace the five old screens. Quick capture is now the add box on Today.
- The calendar gained Day and 3 days, an hour grid, and adding by clicking a time.
- Habits can be ticked for earlier days of the week.
- Regions are called areas and start with plain names. Names you changed are kept.
- Removed: summary tiles, region bars, the ticker, radar, start-up screen, scanlines, glow, row icons and the sample week.

The notes below describe older versions; some of what they mention is gone.

## v0.16: fixes from the December 2026 review
- **Sync.** Points follow the log, so opening an old copy on another device can't roll them back or un-finish a quest. A new device takes your synced settings. Sync retries by itself after opening offline.
- **Undo** (`js/undo.js`) takes back only its own step and leaves tasks from other devices alone. **Restore** and **Reset** apply on every synced device.
- **Google Calendar.** Edits send only the changed fields, so guests and video links stay. Tidying old items never deletes their events. Edits to repeating quests reach Google.
- **Today.** Anything with no date shows under "Side quests and no date", with a button for the full list. The Now line and countdown keep moving.
- **Capture and alerts.** Text typed after editing a sorted item is kept. Moving a task gives it a new alert.
- **Quick add** reads "12/24 party", "at 6:30" (PM unless it says morning), "Dr. Smith", "in 2 weeks", "friday next week" and "Jan 5, 2028".
- Each fixed mistake has a test in `tests/review.test.js`.

## v0.10: roomier, smooth typing, color schemes

- **Room.** On desktop the content uses the full width (no max width), the Today middle column is wider, and type, buttons and text boxes are bigger everywhere (17–18 px text, 52 px fields, 60 px quick-add box). Phone side margins are slimmer.
- **Smooth typing** (`js/type.js`): while a text box has focus, an overlay draws its text so new letters settle in and the caret glides and pulses. The real input stays underneath for typing, selection and paste. Respects reduced motion. Optional key click when Sound is on.
- **Color schemes for the Field manual look**: Night ops (dark), Desert, Coast, Bunker (navy and gold, dark), Berry, Moss. Theme id `field-<tone>` → `data-skin=field data-tone=<tone>`; tones only swap CSS variables in `css/field.css`.

## v0.9: real places and alerts

- **Places via Apple Maps (v0.9.1).** The place box has a "Find in Apple Maps" button that opens Apple Maps searching for what you typed. Pick the spot there, Share → Copy, and paste back into the place box: the link is saved in `item.geo` (`url`, plus `lat/lon/addr` when the link carries them), so the task opens that exact place. (v0.9's in-app OpenStreetMap search was removed; Justin found it weak.)
- **Alerts.** Settings → Alerts turns on notifications, with a default lead time; each task can override it (Alert in the edit sheet). Alerts fire while the app is open or in the background. Opening the app after it was closed shows a recap of missed alerts. On iPhone, notifications need the Home Screen version (iOS 16.4+).
- Alerts with the app fully closed wait for the native iPhone app (decided 2026-12-17).
- Logic: `js/places.js` (`parseMapsLink`), `js/notify.js` (`alertsBetween`); tests in `tests/notify.test.js` and `tests/places.test.js`.

## v0.8.1: where did it go?
- Filing anything shows where it landed ("Call mom: in Coming up, Tue 22 Dec") with a Show button that jumps there and highlights it.
- Today has a "Coming up · next 7 days" list, so reminders and quests for later this week stay in sight.

## v0.8: editable quick add, icons, places, region colors
- Quick add chips (type, day/repeat, time, region, place) are buttons: tap one to change it in a small picker before adding. Changes stick while you keep typing.
- Every task gets an original line icon (`js/icons.js`), picked from its title; override it in the edit sheet.
- Places: "dinner at Olive Garden 7" or the Place field; tasks show a pin that opens Apple Maps. The .ics export writes LOCATION.
- Region colors (Settings → Region names). Work is blue by default; red and six others to choose from.
- Teaching and grading words (lesson, grade, essays, students, period 3…) file under work unless you change it.
- Fix: renaming a region on one device could be undone by another device re-saving. Settings now merge by `settingsAt`.
- Faster screen entrance, press ripples, and a bouncier check-off.

## v0.7: recurring tasks and long-term tracking
- Any item can repeat: every day, weekdays, every week or every other week on chosen days, every N days/weeks/months/years, monthly, yearly, with an optional end date (Repeat in the add/edit sheet).
- Typing works too: "gym every mon wed fri 6am", "take out trash every other week on tuesday", "water plants every 3 days", "read daily", "standup weekdays 9", "pay rent monthly", "call grandma sundays".
- Each day of a repeating item is ticked separately and kept in `hits` (about two years). A missed day of a repeating main quest costs happiness like any missed main quest.
- Report → "Repeating tasks and habits": a 12-week done/missed grid per item, the current run, and the last-30-day rate. Opening a repeating item shows its 16-week grid, best run and totals.
- Rules live in `js/repeat.js` (pure functions, tested in `tests/repeat.test.js`); the .ics export writes them as RRULEs.

## v0.6: Field manual look
- New default look: light, warm paper background, white rounded cards, Space Grotesk headings, Inter text, IBM Plex Mono labels, dark ink buttons with a lime accent. Styles live in `css/field.css`, all scoped to `data-skin=field`.
- The five terminal skins are still in Settings → Look and keep their all-caps voice (UI text is written in sentence case; the retro skins upper-case it in CSS).
- Existing saves switch to the new look once (`settings.look6`); pick a terminal skin again any time.

## v0.5: undo and type-and-go
- **Undo**: every complete, delete, edit and add shows a toast with an UNDO button for 5 seconds. Ctrl/Cmd+Z also undoes.
- **Quick add** on Today: type "dinner with sam today 7" and press Enter. Bare numbers next to a date word become times (7 → 7 PM for evening-ish hours 1–11, "tomorrow 7:30", "by fri 5").
- **Live fill**: in the add sheet, typing the title fills in date, time, type and region (shown as DETECTED); the date words are stripped from the title on save. Capture sorts live as you type.
- **Swipe right** on a quest (touch) to complete it.
- Progress ring for today's main quests; sheets slide up from the bottom on phones.
- Keys: 1–5 screens, N new, / quick add, Ctrl+Enter sort, Ctrl/Cmd+Z undo.

## v0.11: layout rearrange
- Happiness and threat are small badges beside the rank on Today.
- Inbox has its own spot (left column on desktop, below the quests on phones).
- Quick capture: Attach files (kept on the device that added them) and a "More options" panel (type, region, date, time, alert, place, link buttons).
- Calendar import/export moved to Settings → Calendar.
- Settings is a menu of sections.
- Quests can carry link buttons (`item.links = [{label, url}]`), shown on the right of the quest. Files: `item.files` metadata, bytes in IndexedDB (js/links.js).

## Google Calendar sync (two-way)

Settings → Calendar → Connect Google Calendar. Uses the Firebase Google sign-in plus the
`calendar.events` scope, and the Calendar REST API from the browser (free, no server).
Logic is in `js/gcal.js` (tested in `tests/gcal.test.js`), the token in `js/gcal-auth.js`.
One-time setup in Google Cloud (project `outpost-ec43d`): enable the Google Calendar API,
add the `calendar.events` scope on the OAuth consent screen, and add yourself as a test user.
