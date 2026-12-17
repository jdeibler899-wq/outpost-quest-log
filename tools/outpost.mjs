#!/usr/bin/env node
// Claude's side of Claude access (see js/claude.js). Reads the quest log copy
// and sends requests the app applies the next time it's open on any device.
// Needs no sign-in, only the key from Settings → Claude access.
//
//   node tools/outpost.mjs read   [--json]                  today's view, or the raw JSON
//   node tools/outpost.mjs add    '{"title":"Call mom","type":"side","region":"people","date":"2026-12-18","time":"18:00"}'
//   node tools/outpost.mjs update ITEM_ID '{"date":"2026-12-19","time":"09:00"}'
//   node tools/outpost.mjs done   ITEM_ID [YYYY-MM-DD]      finish a quest (or tick a repeat for a day)
//   node tools/outpost.mjs status                           what happened to recent requests
//
// Key: --key KEY or OUTPOST_CLAUDE_KEY. Fields Claude may set: title, type
// (main|side|event|reminder), region (an id from `read`), date, time (24h
// HH:MM), notes, place, links (list of {label,url}, null clears). Nothing can be deleted. Behind a proxy, run with
// NODE_USE_ENV_PROXY=1.

import cfg from '../js/firebase-config.js';

const argv = process.argv.slice(2);
const ki = argv.indexOf('--key');
const key = ki >= 0 ? argv[ki + 1] : process.env.OUTPOST_CLAUDE_KEY;
const args = argv.filter((a, i) => i !== ki && i !== ki + 1 || ki < 0);
const json = args.includes('--json');
const [cmd, a1, a2] = args.filter(a => a !== '--json');
if (!['read', 'add', 'update', 'done', 'status'].includes(cmd) || !key || key.length < 40) {
  console.error('usage: outpost.mjs read|add|update|done|status [...] (--key KEY or OUTPOST_CLAUDE_KEY)');
  process.exit(2);
}
const url = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/(default)/documents/bridge/${key}`;

function toValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue) } };
  if (typeof v === 'object') return { mapValue: { fields: toFields(v) } };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
}
const toFields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toValue(v)]));
function fromValue(v) {
  if ('mapValue' in v) return fromFields(v.mapValue.fields || {});
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  return v.stringValue ?? v.timestampValue;
}
const fromFields = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, fromValue(v)]));

async function load() {
  const r = await fetch(`${url}?key=${cfg.apiKey}`);
  if (r.status === 404) { console.error('No copy found for this key. Claude access may be off, or the key was replaced: ask for the new key from Settings → Claude access.'); process.exit(1); }
  if (!r.ok) { console.error(r.status, await r.text()); process.exit(1); }
  const doc = await r.json();
  return { data: fromFields(doc.fields || {}), updateTime: doc.updateTime };
}

const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const parse = s => { try { return JSON.parse(s); } catch { console.error('Not valid JSON:', s); process.exit(2); } };

async function send(op) {
  // Append with a precondition on the doc's update time, retrying if the app
  // wrote in between, so no request is lost.
  for (let tries = 0; tries < 5; tries++) {
    const { data, updateTime } = await load();
    const ops = [...(data.ops || []), { id: rid(), at: new Date().toISOString(), ...op }];
    const r = await fetch(`${url}?key=${cfg.apiKey}&updateMask.fieldPaths=ops&currentDocument.updateTime=${encodeURIComponent(updateTime)}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields: { ops: toValue(ops) } }),
    });
    if (r.ok) { console.log(`Sent (${ops.at(-1).id}). The app applies it the next time it's open on any device; run "status" to check.`); return; }
    if (r.status !== 400 && r.status !== 409 && r.status !== 412) { console.error(r.status, await r.text()); process.exit(1); }
  }
  console.error('The doc kept changing; try again.'); process.exit(1);
}

function show(v) {
  const reg = Object.fromEntries(v.regions.map(r => [r.id, r.label || r.name]));
  const line = i => `  [${i.id}] ${i.time ? i.time + ' ' : ''}${i.title} · ${i.type} · ${reg[i.region] || i.region}${i.place ? ' · @' + i.place : ''}${i.overdue ? ' · OVERDUE' : ''}${i.notes ? `\n      ${i.notes.replace(/\n/g, ' ').slice(0, 160)}` : ''}`;
  const open = v.items.filter(i => !i.repeat && !i.done);
  const out = [`Outpost quest log for ${v.name || 'Justin'} · today ${v.today} (day ends ${v.dayEndsAt}) · copy saved ${v.savedAt}`,
    `Happiness ${v.stats.happiness} · threat ${v.stats.threat} · XP ${v.stats.xp} · scrip ${v.stats.scrip}`,
    `Regions: ${v.regions.map(r => `${r.id} = ${r.name}${r.label ? ` (${r.label})` : ''}`).join(', ')}`, ''];
  const sec = (t, list) => { if (list.length) out.push(t, ...list.map(line), ''); };
  sec('Overdue', open.filter(i => i.date && i.date < v.today).sort((a, b) => a.date.localeCompare(b.date)));
  sec('Today', [...open.filter(i => i.date === v.today), ...v.items.filter(i => i.repeat && i.today !== null).map(i => ({ ...i, title: `${i.title} (repeat, ${i.today ? 'done' : 'not done'} today)` }))].sort((a, b) => (a.time || '').localeCompare(b.time || '')));
  const later = open.filter(i => i.date > v.today).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  if (later.length) { out.push('Coming up'); for (const i of later) out.push(line({ ...i, time: `${i.date}${i.time ? ' ' + i.time : ''}` })); out.push(''); }
  sec('No date', open.filter(i => !i.date));
  sec('Repeating', v.items.filter(i => i.repeat).map(i => ({ ...i, title: `${i.title} (${i.repeat.freq}, done ${i.doneDays.length}× in 30 days)` })));
  const done = v.items.filter(i => i.done).sort((a, b) => (b.doneDay || '').localeCompare(a.doneDay || ''));
  if (done.length) out.push(`Finished in the last 30 days: ${done.length} (${done.slice(0, 8).map(i => i.title).join(', ')}${done.length > 8 ? ', …' : ''})`);
  if (v.habits.length) out.push(`Habits: ${v.habits.map(h => `${h.name} ${h.days.length}/30${h.earned ? ' (perk earned)' : ''}`).join(', ')}`);
  console.log(out.join('\n'));
}

if (cmd === 'read') {
  const { data } = await load();
  const v = data.view ? JSON.parse(data.view) : null;
  if (!v) { console.error('The app hasn’t saved a copy yet. Open the app once.'); process.exit(1); }
  if (json) console.log(JSON.stringify(v, null, 2)); else show(v);
  const pending = (data.ops || []).filter(o => !data.applied?.[o.id]);
  if (pending.length) console.log(`\n${pending.length} request(s) waiting for the app to open.`);
} else if (cmd === 'status') {
  const { data } = await load();
  for (const o of (data.ops || []).slice(-20)) {
    const a = data.applied?.[o.id];
    console.log(`${o.at} ${o.op} ${o.item?.title || o.itemId || ''} → ${a ? (a.ok ? 'applied ' + a.at : 'refused: ' + a.msg) : 'waiting for the app'}`);
  }
} else if (cmd === 'add') {
  await send({ op: 'add', item: parse(a1) });
} else if (cmd === 'update') {
  await send({ op: 'update', itemId: a1, set: parse(a2) });
} else if (cmd === 'done') {
  await send({ op: 'done', itemId: a1, ...(a2 ? { day: a2 } : {}) });
}
