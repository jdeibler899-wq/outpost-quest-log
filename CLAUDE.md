# Outpost

A website (top folder) and native iPhone and Mac apps in `native/`. The apps run the website's rules from `js/` and `native/core/`. `README.md` and `native/README.md` describe the features.

## Where things are

- `js/`: `app.js` website screens (large), `store.js` saving and sync, `sync.js` merging, `parser.js` quick add, `game.js` rules, `gcal.js` Google Calendar.
- `native/Outpost/`: `AppModel.swift` app state, `Views/` pages, `Sync/`, `Style.swift` and `Theme.swift` for looks.
- `tools/`: Claude's connectors.
- Tests: `npm test`. After changing `js/`, `css/themes.css` or `native/core/`, run `npm run build:native`.
- Don't read or edit the generated files: `js/vendor/firebase.js`, `native/Outpost/Resources/core.js`, `package-lock.json`. Skip `node_modules/` and `build/`.

## Keep usage low

- One task per thread. When the next request is unrelated, or the conversation is long, say so and suggest a new thread or `/compact`.
- Search first, then read only the lines you need. Don't print whole large files.
- Filter long build and test output (errors, warnings, the last lines). If output was too large and got saved to a file, search that file; don't read it whole.
- Any change to how something looks still gets a real screenshot.
