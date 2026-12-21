// Claude access: a private copy of the quest log that Claude can read, and a
// safe way for Claude to add or change quests.
//
// When Justin turns it on in Settings, the app makes a long random key and
// keeps one Firestore doc, bridge/{key}:
//   { v: 1, at: ISO, view: JSON string (see buildView),
//     ops: [{ id, at, op: 'add'|'update'|'done', ... }],   written by Claude
//     applied: { opId: { at, ok, msg } } }                  written by the app
// Claude (tools/outpost.mjs) reads `view` and appends to `ops`. The app checks
// every request, applies the good ones through its normal save and sync (with
// undo), and records the outcome in `applied`. Claude can't delete anything
// and never touches the real data doc, users/{uid}.
// Turning access off deletes the doc; making a new key cuts the old one off.

import { occursOn } from './repeat.js';
import { reschedule } from './game.js';
import { cleanUrl, labelFor, MAX_LINKS } from './links.js';

const DAY = 864e5;
const TYPES = ['main', 'side', 'event', 'reminder'];
const FIELDS = ['title', 'type', 'region', 'date', 'time', 'notes', 'place', 'links'];
const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const isTime = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export function newKey() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// What Claude sees: open and recent items, habits, stats and region names.
// Left out: settings keys, alert settings, exact map coordinates, the email
// summary, and anything finished more than 30 days ago.
export function buildView(state, day, now = Date.now()) {
  const since = new Date(Date.parse(day) - 30 * DAY).toISOString().slice(0, 10);
  const items = state.items
    .filter(i => i.repeat || !i.done || (i.doneDay || '') >= since)
    .map(i => {
      const o = { id: i.id, title: i.title, type: i.type, region: i.region, date: i.date || null, time: i.time || null };
      if (i.notes) o.notes = i.notes;
      if (i.place) o.place = i.place;
      if (i.links?.length) o.links = i.links;
      if (i.repeat) {
        o.repeat = i.repeat;
        o.doneDays = Object.keys(i.hits || {}).filter(k => k >= since).sort();
        o.today = occursOn(i.repeat, i.date, day) ? !!i.hits?.[day] : null;
      } else {
        o.done = !!i.done;
        if (i.done) o.doneDay = i.doneDay || null;
      }
      if (i.penalized) o.overdue = true;
      if (i.by === 'claude') o.byClaude = true;
      return o;
    });
  const habits = state.habits.map(h => ({ name: h.name, perk: h.perk || null, days: (h.days || []).filter(d => d >= since).sort(), earned: h.earned || null }));
  const history = Object.fromEntries(Object.entries(state.history || {}).filter(([k]) => k >= since));
  return {
    v: 1,
    today: day,
    savedAt: new Date(now).toISOString(),
    name: state.settings.name || '',
    dayEndsAt: `${state.settings.dayEnd}:00`,
    regions: state.settings.regions.map(r => ({ id: r.id, name: r.name, label: r.label || '' })),
    stats: state.stats,
    happinessHistory: history,
    items,
    habits,
    recentLog: state.log.slice(-40).map(l => ({ day: l.day, kind: l.kind, text: l.text })),
  };
}

// Check one request from Claude against the current state. Returns
// { ok: true, change } or { ok: false, msg }.
export function check(state, op) {
  if (!op || typeof op !== 'object' || typeof op.id !== 'string' || !/^[\w-]{6,40}$/.test(op.id)) return { ok: false, msg: 'bad request id' };
  const regions = state.settings.regions.map(r => r.id);
  const clean = (src, isNew) => {
    const out = {};
    for (const k of Object.keys(src || {})) if (!FIELDS.includes(k)) return { msg: `can't set ${k}` };
    if ('title' in src) { if (typeof src.title !== 'string' || !src.title.trim() || src.title.length > 200) return { msg: 'title must be 1-200 characters' }; out.title = src.title.trim(); }
    if ('type' in src) { if (!TYPES.includes(src.type)) return { msg: `type must be one of ${TYPES.join(', ')}` }; out.type = src.type; }
    if ('region' in src) { if (!regions.includes(src.region)) return { msg: `region must be one of ${regions.join(', ')}` }; out.region = src.region; }
    if ('date' in src) { if (src.date !== null && !isDate(src.date)) return { msg: 'date must be YYYY-MM-DD' }; out.date = src.date; }
    if ('time' in src) { if (src.time !== null && !isTime(src.time)) return { msg: 'time must be HH:MM (24-hour)' }; out.time = src.time; }
    if ('notes' in src) { if (typeof src.notes !== 'string' || src.notes.length > 2000) return { msg: 'notes must be text under 2000 characters' }; out.notes = src.notes; }
    if ('place' in src) { if (src.place !== null && (typeof src.place !== 'string' || src.place.length > 200)) return { msg: 'place must be text under 200 characters' }; out.place = src.place; }
    if ('links' in src) {
      if (src.links === null) out.links = null;
      else {
        if (!Array.isArray(src.links) || src.links.length > MAX_LINKS) return { msg: `links must be a list of up to ${MAX_LINKS} {label, url}` };
        const l = [];
        for (const x of src.links) {
          const url = cleanUrl(x && x.url);
          if (!url || (x.label != null && (typeof x.label !== 'string' || x.label.length > 20))) return { msg: 'each link needs an http(s) url and a label under 20 characters' };
          l.push({ label: x.label?.trim() || labelFor(url), url });
        }
        out.links = l.length ? l : null;
      }
    }
    if (isNew && !out.title) return { msg: 'a new quest needs a title' };
    return { out };
  };
  if (op.op === 'add') {
    const c = clean(op.item, true);
    if (c.msg) return { ok: false, msg: c.msg };
    const id = 'c-' + op.id;
    if (state.items.some(i => i.id === id)) return { ok: false, msg: 'already added' };
    return { ok: true, change: { kind: 'add', item: { id, type: 'side', region: regions.includes('self') ? 'self' : regions[0], date: null, time: null, notes: '', ...c.out, done: false, created: Date.now(), by: 'claude' } } };
  }
  const it = state.items.find(i => i.id === op.itemId);
  if (!it) return { ok: false, msg: `no quest with id ${op.itemId}` };
  if (op.op === 'update') {
    const c = clean(op.set, false);
    if (c.msg) return { ok: false, msg: c.msg };
    if (!Object.keys(c.out).length) return { ok: false, msg: 'nothing to change' };
    return { ok: true, change: { kind: 'update', id: it.id, set: c.out } };
  }
  if (op.op === 'done') {
    if (it.repeat) {
      const day = op.day || null;
      if (day && !isDate(day)) return { ok: false, msg: 'day must be YYYY-MM-DD' };
      return { ok: true, change: { kind: 'done', id: it.id, day } };
    }
    if (it.done) return { ok: false, msg: 'already done' };
    return { ok: true, change: { kind: 'done', id: it.id } };
  }
  return { ok: false, msg: `unknown op ${op.op}` };
}

// Apply checked changes to the state. `complete` is game.complete. Returns a
// short description of what happened for each.
export function applyChange(state, change, complete, day, now = new Date()) {
  if (change.kind === 'add') { state.items.push(change.item); return `added “${change.item.title}”`; }
  const it = state.items.find(i => i.id === change.id);
  if (!it) return null;
  if (change.kind === 'update') {
    if ('date' in change.set) reschedule(it, change.set.date, undefined, day);   // a new day is a fresh deadline
    for (const [k, v] of Object.entries(change.set)) { if ((k === 'place' || k === 'links') && !v) delete it[k]; else it[k] = v; }
    if ('place' in change.set) delete it.geo;   // the pin belonged to the old place
    return `updated “${it.title}”`;
  }
  if (change.kind === 'done') {
    if (it.repeat) {
      const occ = change.day || day;
      if (it.hits?.[occ]) return null;   // already ticked: don't untick
      const r = complete(state, it.id, now, occ);
      return r ? `ticked “${it.title}”` : null;
    }
    if (it.done) return null;
    complete(state, it.id, now);
    return `finished “${it.title}”`;
  }
  return null;
}

// Watch bridge/{key}: keep the view up to date and apply Claude's requests.
export function mountClaude({ getKey, getState, getFirebase, onChanges, complete, dayOf, ready = Promise.resolve() }) {
  let keyNow = null, unsub = null, ref = null, fb = null, pushed = '', timer = null, busy = false;

  async function connect() {
    const key = getKey();
    if (key === keyNow) return;
    keyNow = key; unsub?.(); unsub = null; ref = null; pushed = '';
    if (!key) return;
    await ready;   // sync first, so requests are checked against the real quest log
    fb = await getFirebase().catch(() => null);
    if (!fb || keyNow !== key) return;
    ref = fb.sdk.doc(fb.db, 'bridge', key);
    unsub = fb.sdk.onSnapshot(ref, snap => { if (snap.exists() && !snap.metadata.hasPendingWrites) takeOps(); },
      e => console.warn('claude bridge', e));
    push(true);
  }

  // Pick up Claude's requests. A transaction marks them applied first, so two
  // open devices can't both apply the same one.
  async function takeOps() {
    if (busy || !ref) return;
    busy = true;
    try {
      const results = [];
      await fb.sdk.runTransaction(fb.db, async tx => {
        results.length = 0;
        const d = (await tx.get(ref)).data() || {};
        const applied = { ...(d.applied || {}) };
        const todo = (d.ops || []).filter(o => o && !applied[o.id]);
        if (!todo.length) return;
        const t = new Date().toISOString();
        for (const op of todo) {
          const c = check(getState(), op);
          results.push(c);
          applied[op.id] = { at: t, ok: c.ok, msg: c.ok ? 'applied' : c.msg };
        }
        // forget outcomes after 14 days
        const old = Date.now() - 14 * DAY;
        const ops = (d.ops || []).filter(o => o && Date.parse(o.at || 0) >= old);
        for (const id of Object.keys(applied)) if (!ops.some(o => o.id === id) && Date.parse(applied[id].at) < old) delete applied[id];
        tx.update(ref, { applied, ops });
      });
      // Read the state only now: a sync may have replaced it while we waited.
      const state = getState(), done = [];
      for (const c of results) if (c.ok) { const m = applyChange(state, c.change, complete, dayOf(state)); if (m) done.push(m); }
      if (done.length) onChanges(done);
    } catch (e) { console.warn('claude ops', e); }
    finally { busy = false; }
  }

  // Refresh the view Claude reads, at most every few seconds.
  function push(now = false) {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!ref) return;
      const state = getState();
      const view = buildView(state, dayOf(state));
      const json = JSON.stringify({ ...view, savedAt: 0 });
      if (json === pushed) return;
      try {
        await fb.sdk.runTransaction(fb.db, async tx => { tx.set(ref, { v: 1, at: new Date().toISOString(), view: JSON.stringify(view) }, { merge: true }); });
        pushed = json;
      } catch (e) { console.warn('claude view', e); }
    }, now ? 300 : 4000);
  }

  // Turn off: remove the doc so nothing stays readable.
  async function remove(key) {
    clearTimeout(timer); unsub?.(); unsub = null; ref = null; keyNow = null;
    const f = fb || await getFirebase().catch(() => null);
    if (!f || !key) return;
    try { const r = f.sdk.doc(f.db, 'bridge', key); await f.sdk.runTransaction(f.db, async tx => { tx.delete(r); }); } catch (e) { console.warn('claude off', e); }
  }

  return { refresh() { connect().then(() => push()); }, remove };
}
