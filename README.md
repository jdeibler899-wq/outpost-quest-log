# Outpost quest log: web app v0.2

A retro terminal life organizer that runs your to-dos, reminders and calendar
as a game. This is build step 1 of 3: web app now, then a native iPhone app
that reuses these rules, then the Apple Watch.

No API, no account and no server. Everything runs on your device.

## What's in this version

| Screen | What works |
|---|---|
| **STAT** (Today) | Happiness and threat meters, level and XP bar, scrip, today's main quests with check-off, overdue quests, the daily bonus quest, other items due today, side quests, and perks (habits) with 21-day progress |
| **ADD** (Quick capture) | Type or dictate a run-on list. The on-device sorter splits it into items and picks the type, date, time and region. Guesses get a flag; anything it can't place goes to "Needs review". You can also add an item by hand |
| **CAL** | Week and month views with item dots, an agenda for the chosen day, the day-end line, `.ics` export (Google and Apple Calendar can both subscribe to or import it) and `.ics` import |
| **DATA** (Weekly report) | Happiness by day, main quests done, XP earned, threat, how each region did, a written week note, and "Plan next week", which copies your week plus a planning request to paste into a Claude chat |
| **SET** | Five terminal colors (classic green, amber, ice blue, paper white, magenta), scanlines, glow (off/low/high), haptics, sound, the time the day ends (default 4 AM), region names, backup and restore, a sample week, and reset |

## Phone and desktop layouts

- **Phone (under 960px wide):** one column with tabs along the bottom, like the mockups.
- **Desktop:** a sidebar on the left and multi-column screens. Today shows meters and perks, main quests and side quests side by side. The calendar becomes a full week board or month grid with item titles in each day. Capture shows the input and the sorted results next to each other.
- **Desktop keys:** 1 to 5 switch screens, N jumps to quick capture, Ctrl+Enter (Cmd+Enter on Mac) sorts.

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
npm test          # 7 tests of the sorter, game rules and calendar file
npm start         # serves the app at http://localhost:8080
```

## Install on your phone's home screen

The home-screen install and offline mode need the folder hosted over HTTPS.
Free options: GitHub Pages, Netlify Drop (drag the folder in) or Cloudflare
Pages. Then open the address on the phone:

- iPhone (Safari): Share → Add to Home Screen.
- Android (Chrome): menu → Install app.

Data is saved in that browser. Use SET → Back up to move it.

## Files

```
index.html             the five screens
css/app.css            look and the five color themes
js/app.js              screens, buttons, voice, import/export
js/game.js             scoring and day-end rules (reused by iPhone/Watch later)
js/parser.js           on-device quick-capture sorter
js/dates.js            local date helpers and the 4 AM day
js/store.js            saving
js/ics.js              calendar file export and import
sw.js, manifest.webmanifest, icon*  installable app pieces
tests/rules.test.js    tests
```

## Next steps

1. Live two-way Google Calendar sync (needs a Google Cloud OAuth client ID for your hosted address).
2. Optional "sort with Claude" button using your own API key, only when you press it.
3. Native iPhone app with Apple Calendar and Reminders sync.
4. Apple Watch: today's main quests, voice capture, happiness number.
