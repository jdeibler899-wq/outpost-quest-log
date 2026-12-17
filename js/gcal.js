// Two-way sync with Google Calendar (primary calendar, Calendar REST API).
//
// What it does:
// - Dated quests and events here become Google events (tagged with the item id
//   in extendedProperties.private.outpostId so they can be found again).
// - Events made in Google show up here as events.
// - Edits and deletes travel both ways. If both sides changed the same
//   record since the last sync, this app wins.
//
// The link between records lives in state.gcal.map {itemId: {g, upd, h}}:
//   g   Google event id
//   upd Google's `updated` stamp the last time we saw the event
//   h   hash of the item fields we last agreed on
// so "who changed it" is decided by comparing stamps and hashes, not clocks,
// and the map syncs to other devices with the rest of the state.
//
// Limits: repeating quests go to Google one way (edit them here). Repeating
// events made in Google come in as single occurrences inside the sync window.

import { pad, dayKey, addDays, fromKey } from './dates.js';
import { toRRule } from './repeat.js';

export const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
export const PAST_DAYS = 30;
export const FUTURE_DAYS = 120;

const isQuest = it => it.type === 'main' || it.type === 'side';
const LABEL = { main: 'Main quest: ', side: 'Side quest: ' };

export function hashItem(it) {
  return JSON.stringify([it.title, it.type, it.date, it.time || '', it.notes || '', it.place || '', it.repeat ? '' : !!it.done, it.repeat || null]);
}

const stripTitle = s => String(s || '').replace(/^(Main|Side) quest:\s*/, '').replace(/\s*✓$/, '').trim();

function addMinutes(date, time, mins) {
  const [h, m] = time.split(':').map(Number);
  const [y, mo, d] = date.split('-').map(Number);
  const e = new Date(y, mo - 1, d, h, m + mins);
  return { date: dayKey(e), time: `${pad(e.getHours())}:${pad(e.getMinutes())}` };
}

// Our item -> Google event body.
export function toEvent(it, regions, tz) {
  const reg = regions.find(r => r.id === it.region);
  const body = {
    summary: (LABEL[it.type] || '') + it.title + (it.done && !it.repeat ? ' ✓' : ''),
    description: [reg ? reg.name : '', it.notes || ''].filter(Boolean).join('\n'),
    location: it.place || '',
    extendedProperties: { private: { outpostId: it.id } },
  };
  if (it.time) {
    const mins = it.dur || (it.type === 'event' ? 60 : 15);
    const end = addMinutes(it.date, it.time, mins);
    body.start = { dateTime: `${it.date}T${it.time}:00`, timeZone: tz };
    body.end = { dateTime: `${end.date}T${end.time}:00`, timeZone: tz };
  } else {
    body.start = { date: it.date };
    body.end = { date: addDays(it.date, 1) };
  }
  if (it.repeat) {
    const rule = toRRule({ ...it.repeat, end: null });
    const until = it.repeat.end ? `;UNTIL=${it.repeat.end.replace(/-/g, '')}${it.time ? 'T235959Z' : ''}` : '';
    body.recurrence = [`RRULE:${rule}${until}`];
  }
  return body;
}

// Google event -> plain fields for an item (or null if it can't be placed on a day).
export function fromEvent(ev) {
  if (!ev.start) return null;
  const f = { g: ev.id, title: stripTitle(ev.summary) || '(no title)', notes: (ev.description || '').slice(0, 500), place: ev.location || '' };
  if (ev.start.dateTime) {
    const s = new Date(ev.start.dateTime), e = new Date(ev.end?.dateTime || ev.start.dateTime);
    f.date = dayKey(s); f.time = `${pad(s.getHours())}:${pad(s.getMinutes())}`;
    f.dur = Math.max(5, Math.round((e - s) / 60000)) || 60;
  } else if (ev.start.date) { f.date = ev.start.date; f.time = null; }
  else return null;
  return f;
}

// Work out what to do. Pure: no network, nothing changed.
// events: Google events listed for [from, to]. Returns lists of operations.
export function plan({ items, map, events, from, to, pushQuests = true }) {
  const byG = new Map(events.map(e => [e.id, e]));
  const own = new Map();            // item id -> event, for relinking after a lost map
  for (const e of events) { const id = e.extendedProperties?.private?.outpostId; if (id && e.status !== 'cancelled') own.set(id, e); }
  const mappedG = new Set(Object.values(map).map(m => m.g));
  const ops = { create: [], update: [], remove: [], pull: [], pullNew: [], dropLocal: [], relink: [], verify: [] };
  const live = new Set();
  for (const it of items) {
    if (!it.date || it.type === 'review') continue;
    live.add(it.id);
    const m = map[it.id];
    if (!m) {
      if (it.date < from) continue;
      const known = own.get(it.id);
      if (known) { ops.relink.push({ item: it, ev: known }); continue; }
      if (isQuest(it) && !pushQuests) continue;
      ops.create.push(it);
      continue;
    }
    const ev = byG.get(m.g);
    const inWin = it.date >= from && it.date <= to;
    const lChanged = hashItem(it) !== m.h;
    if (!ev) {
      // Not in the list: could be deleted, or just not listed yet. Ask Google directly before acting.
      if (inWin && !it.repeat) ops.verify.push({ item: it, g: m.g, lChanged });
      continue;
    }
    if (ev.status === 'cancelled') {
      if (lChanged) ops.create.push(it);                // edited here after Google deleted it: keep it
      else ops.dropLocal.push(it);
      continue;
    }
    const gChanged = ev.updated !== m.upd;
    if (it.repeat) { if (lChanged) ops.update.push({ item: it, g: m.g }); continue; }
    if (lChanged) ops.update.push({ item: it, g: m.g });
    else if (gChanged) ops.pull.push({ item: it, ev });
  }
  // map entries whose item is gone: delete in Google
  for (const [id, m] of Object.entries(map)) if (!live.has(id)) ops.remove.push({ id, g: m.g });
  // Google events we have never seen
  const removedG = new Set(ops.remove.map(r => r.g));
  for (const e of events) {
    if (e.status === 'cancelled' || mappedG.has(e.id) || removedG.has(e.id)) continue;
    if (e.extendedProperties?.private?.outpostId) continue;       // ours, handled above
    if (e.recurringEventId && mappedG.has(e.recurringEventId)) continue;
    const f = fromEvent(e);
    if (f) ops.pullNew.push({ ev: e, f });
  }
  return ops;
}

// ---------- network ----------
export class AuthError extends Error { constructor() { super('Google Calendar sign-in expired'); this.code = 'gcal/auth'; } }

async function call(token, method, url, body) {
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) throw new AuthError();
  if (r.status === 404 || r.status === 410) return { gone: true };
  if (!r.ok) {
    let msg = ''; try { msg = (await r.json()).error?.message || ''; } catch {}
    const e = new Error(msg || `Google Calendar error ${r.status}`); e.code = r.status === 403 ? 'gcal/forbidden' : `gcal/${r.status}`; throw e;
  }
  return r.status === 204 ? {} : r.json();
}

async function listEvents(token, from, to) {
  const out = [];
  let pageToken = '';
  do {
    const q = new URLSearchParams({ singleEvents: 'true', showDeleted: 'true', maxResults: '2500', timeMin: fromKey(from).toISOString(), timeMax: fromKey(addDays(to, 1)).toISOString() });
    if (pageToken) q.set('pageToken', pageToken);
    const res = await call(token, 'GET', `${API}?${q}`);
    out.push(...(res.items || []));
    pageToken = res.nextPageToken || '';
  } while (pageToken);
  return out;
}

// Run one sync. `state` is changed in place; `mkItem(fields)` builds a new item
// from a Google event (the app fills in id, region and the rest).
// Returns counts for a toast, or throws AuthError.
export async function sync(token, state, { mkItem, today, tz = Intl.DateTimeFormat().resolvedOptions().timeZone }) {
  state.gcal ||= { map: {} };
  const g = state.gcal; g.map ||= {};
  const from = addDays(today, -PAST_DAYS), to = addDays(today, FUTURE_DAYS);
  const events = await listEvents(token, from, to);
  const ops = plan({ items: state.items, map: g.map, events, from, to, pushQuests: g.quests !== false });
  const regions = state.settings.regions;
  const n = { sent: 0, got: 0, removed: 0 };
  const link = (it, ev) => { g.map[it.id] = { g: ev.id, upd: ev.updated, h: hashItem(it) }; };

  for (const { item, ev } of ops.relink) g.map[item.id] = { g: ev.id, upd: ev.updated, h: '' };
  const relinked = ops.relink.map(r => ({ item: r.item, g: r.ev.id }));
  for (const { item, g: gid, lChanged } of ops.verify) {
    const r = await call(token, 'GET', `${API}/${encodeURIComponent(gid)}`);
    if (r.gone || r.status === 'cancelled') (lChanged ? ops.create : ops.dropLocal).push(item);
  }
  for (const it of ops.create) {
    const ev = await call(token, 'POST', API, toEvent(it, regions, tz));
    link(it, ev); n.sent++;
  }
  for (const { item, g: id } of [...ops.update, ...relinked]) {
    const ev = await call(token, 'PUT', `${API}/${encodeURIComponent(id)}`, toEvent(item, regions, tz));
    if (ev.gone) { const c = await call(token, 'POST', API, toEvent(item, regions, tz)); link(item, c); }
    else link(item, ev);
    n.sent++;
  }
  for (const { id, g: gid } of ops.remove) {
    await call(token, 'DELETE', `${API}/${encodeURIComponent(gid)}`);
    delete g.map[id]; n.removed++;
  }
  for (const { item, ev } of ops.pull) {
    const f = fromEvent(ev);
    if (!f) continue;
    for (const k of ['title', 'date', 'time', 'notes', 'place']) item[k] = f[k] ?? (k === 'time' ? null : '');
    if (f.dur) item.dur = f.dur; else delete item.dur;
    // a quest keeps its done mark if Google's title still carries the check
    if (!item.repeat && item.type !== 'event') item.done = /✓\s*$/.test(ev.summary || '') ? true : item.done;
    link(item, ev); n.got++;
  }
  for (const it of ops.dropLocal) {
    state.items.splice(state.items.indexOf(it), 1);
    delete g.map[it.id]; n.removed++;
  }
  for (const { ev, f } of ops.pullNew) {
    const it = mkItem(f);
    state.items.push(it);
    link(it, ev); n.got++;
  }
  g.last = Date.now();
  return n;
}
