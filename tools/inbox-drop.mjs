#!/usr/bin/env node
// Read or write the email-summary doc (drops/{token}) the Inbox card shows.
// Used by the twice-daily scheduled task; needs no sign-in, only the token.
//
//   node tools/inbox-drop.mjs get  --token TOKEN            prints the doc as JSON
//   node tools/inbox-drop.mjs put  --token TOKEN file.json  writes the fields in file.json
//
// `put` never touches `cleared` (the app owns it), so a clear tapped while the
// task runs isn't lost. Behind a proxy, run with NODE_USE_ENV_PROXY=1.

import cfg from '../js/firebase-config.js';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const cmd = args[0];
const ti = args.indexOf('--token');
const token = ti >= 0 ? args[ti + 1] : process.env.OUTPOST_INBOX_TOKEN;
if (!['get', 'put'].includes(cmd) || !token || token.length < 32) {
  console.error('usage: inbox-drop.mjs get|put --token TOKEN [file.json]');
  process.exit(2);
}
const url = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents/drops/${token}`;

// Firestore REST values <-> plain JSON
export function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === 'object') return { mapValue: { fields: toFields(v) } };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
}
const toFields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toValue(v)]));
export function fromValue(v) {
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  return v.stringValue;
}
const fromFields = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, fromValue(v)]));

if (cmd === 'get') {
  const r = await fetch(`${url}?key=${cfg.apiKey}`);
  if (r.status === 404) { console.log('{}'); process.exit(0); }
  if (!r.ok) { console.error(r.status, await r.text()); process.exit(1); }
  console.log(JSON.stringify(fromFields((await r.json()).fields || {}), null, 2));
} else {
  const data = JSON.parse(readFileSync(args.find((a, i) => i > 0 && a !== '--token' && args[i - 1] !== '--token'), 'utf8'));
  delete data.cleared;
  const mask = Object.keys(data).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const r = await fetch(`${url}?key=${cfg.apiKey}&${mask}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fields: toFields(data) }),
  });
  if (!r.ok) { console.error(r.status, await r.text()); process.exit(1); }
  console.log('saved', Object.keys(data).join(', '));
}
