# Outpost connector

A small Cloudflare Worker that lets Claude read and change Outpost from any
device, with no Mac needed. It runs on Cloudflare's free plan.

- It keeps a copy of open and recently finished quests and of the lists (titles, dates, notes), plus changes waiting for the app. iCloud still syncs the devices.
- Claude can add, change, finish and suggest. It can't delete.
- Only one GitHub account can sign in, both for Claude and to connect the app.
- Turning the connector off on the last connected device deletes the copy.

`npm install && npm test` runs the whole thing in Cloudflare's local runtime
with a pretend GitHub.

## Deploy

No secret goes in this repository or in a chat.

1. `npm install`
2. `npx wrangler login --scopes account:read user:read workers_scripts:write workers_kv:write`, then approve in the browser.
3. `npx wrangler deploy`. It creates the KV namespace and prints the address, `https://outpost-connector.<subdomain>.workers.dev`. A new account is asked to pick the subdomain first.
4. At https://github.com/settings/applications/new, register an OAuth app: name `Outpost connector`, homepage the address, callback URL the address followed by `/callback`. Leave device flow off.
5. Store the three settings. Paste each value only at wrangler's prompt, or pipe it from the clipboard (`pbpaste | npx wrangler secret put NAME`), then clear the clipboard.
   - `GITHUB_CLIENT_ID`
   - `GITHUB_CLIENT_SECRET`
   - `OWNER_GITHUB_ID`: the number from `gh api users/<login> --jq .id`
6. Check that strangers are refused: `curl -si -X POST <address>/mcp` and `curl -si -X POST <address>/app/sync` must both answer 401.
7. In Claude, add a custom connector with the URL `<address>/mcp`, choose to sign in, and approve with GitHub.

`npx wrangler logout` afterwards removes this computer's access to Cloudflare.

## The app's side

`POST /app/sync` with `Authorization: Bearer <device key>`:

```
{ "v": 1, "device": "<random id>", "savedAt": <state.savedAt>, "snapshot": {…}, "results": [{ "id": "<change>", "results": [{ "ok": true }] }] }
→ { "changes": [{ "id": "…", "at": <ms since 1970>, "ops": [ … ] }] }
```

- `snapshot` is `claudeSnapshot()`. A copy with an older `savedAt` than the stored one is ignored.
- Each device has its own key. A change is handed to one device, once; nothing goes to another device for 2 minutes. `results` may leave changes out: those are offered again after the 2 minutes, to another device first.
- The item added by op `n` of change `C` gets the id `c-C-n` (list items `c-C-n-k`), and is skipped if that id exists or was deleted.
- To connect: open `/pair?challenge=<base64url SHA-256 of a random verifier>` in a sign-in session. It returns to `outpost://paired?code=…`; `POST /pair/token {code, verifier}` answers `{key}`.
- To turn off: `POST /app/unlink` with the same header.
