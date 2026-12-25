// Two-way sync with Google Calendar (primary calendar, Calendar REST API).
//
// What it does:
// - Dated quests and events here become Google events (tagged with the item id
//   in extendedProperties.private.outpostId so they can be found again).
// - Events made in Google show up here as events.
// - Edits and deletes travel both ways. If both sides changed the same
//   record since the last sync, this app wins.
//
// - Edits send only the fields that changed, so guests, video links and
//   anything else Google keeps on the event stay as they are.
// - Checking off an event stays in this app; quests get a check mark in Google.
//
// The link between records lives in state.gcal.map {itemId: {g, upd, h, d}}:
//   g   Google event id
//   upd Google's `updated` stamp the last time we saw the event
//   h   hash of the item fields we last agreed on
//   d   last day of the item, so tidying away old items here never deletes
//       their events in Google
// so "who changed it" is decided by comparing stamps and hashes, not clocks,
// and the map syncs to other devices with the rest of the state.
//
// Items with no day (side quests and reminders usually have none) go to Google
// as all-day events on today while they are open. Each day the event moves to
// the new today, and once the item is done it stays on its last day. Dating the
// event in Google (dragging it) gives the item that day here too.
//
// If such an event is deleted in Google, the item is kept and stops being sent (item.noCal).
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
// Quests are told apart by color in Google, with no words in the title:
// main = Tomato (red), side = Blueberry (blue).
const COLOR = { main: '11', side: '9' };
// Bump when the way events look changes, so every linked event is refreshed once.
export const FMT = 2;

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

// The item as Google sees it: undated open items sit on today, undated done
// ones stay where they last were (`m.u`). Returns null when it has no place.
export function effective(it, today, m, undated = true) {
  if (!it || it.type === 'review') return null;
  if (it.date) return it;
  if (it.repeat || it.noCal || !undated) return null;
  const day = it.done ? m?.u : today;
  return day ? { ...it, date: day, _float: true } : null;
}

// Our item -> Google event body.
export function toEvent(it, regions, tz) {
  const reg = regions.find(r => r.id === it.region);
  const body = {
    summary: it.title + (it.done && !it.repeat && isQuest(it) ? ' ✓' : ''),
    description: [reg ? reg.name : '', it.notes || ''].filter(Boolean).join('\n'),
    location: it.place || '',
    extendedProperties: { private: { outpostId: it.id } },
    ...(COLOR[it.type] ? { colorId: COLOR[it.type] } : {}),
  };
  if (it.time) {
    const mins = it.dur || (it.type === 'event' ? 60 : 15);
    const end = addMinutes(it.date, it.time, mins);
    body.start = { dateTime: `${it.date}T${it.time}:00`, timeZone: tz };
    body.end = { dateTime: `${end.date}T${end.time}:00`, timeZone: tz };
  } else {
    body.start = { date: it.date };
    body.end = { date: addDays(it.date, it.days || 1) };
  }
  if (it.repeat) {
    const rule = toRRule({ ...it.repeat, end: null });
    const until = it.repeat.end ? `;UNTIL=${it.repeat.end.replace(/-/g, '')}${it.time ? 'T235959Z' : ''}` : '';
    body.recurrence = [`RRULE:${rule}${until}`];
  }
  return body;
}

// Only what changed since we last agreed (`h`), as a patch for an existing event.
// `ev` is Google's copy when we have it: it knows how long the event is.
export function toPatch(it, h, regions, tz, ev = null, force = false) {
  let was = null;
  try { was = JSON.parse(h); } catch {}
  const f = ev && fromEvent(ev);
  const span = f ? { dur: it.dur || (it.time && f.time ? f.dur : undefined), days: it.days || f.days } : {};
  const all = toEvent({ ...it, ...span }, regions, tz);
  // start/end keep either a day or a clock time; the unused one has to be cleared
  const whole = p => ({ date: null, dateTime: null, timeZone: null, ...p });
  const [title, type, date, time, notes, place, , repeat] = was || [];
  const body = {};
  if (!was || force || title !== it.title || type !== it.type || (isQuest(it) && was[6] !== (it.repeat ? '' : !!it.done))) body.summary = all.summary;
  if (!was || force || type !== it.type) body.colorId = COLOR[it.type] || null;
  if (!was || notes !== (it.notes || '')) body.description = all.description;
  if (!was || place !== (it.place || '')) body.location = all.location;
  if (!was || date !== it.date || time !== (it.time || '')) { body.start = whole(all.start); body.end = whole(all.end); }
  if (was ? JSON.stringify(repeat) !== JSON.stringify(it.repeat || null) : it.repeat) body.recurrence = all.recurrence || [];
  // a repeating event needs its time zone sent along with the rule
  if (body.recurrence?.length && !body.start) { body.start = whole(all.start); body.end = whole(all.end); }
  if (!was) body.extendedProperties = all.extendedProperties;
  return body;
}

// Google event -> plain fields for an item (or null if it can't be placed on a day).
export function fromEvent(ev) {
  if (!ev.start) return null;
  const f = { g: ev.id, title: stripTitle(ev.summary) || '(no title)', notes: (ev.description || '').slice(0, 8000), place: ev.location || '' };
  if (ev.start.dateTime) {
    const s = new Date(ev.start.dateTime), e = new Date(ev.end?.dateTime || ev.start.dateTime);
    f.date = dayKey(s); f.time = `${pad(s.getHours())}:${pad(s.getMinutes())}`;
    f.dur = Math.max(5, Math.round((e - s) / 60000)) || 60;
  } else if (ev.start.date) {
    f.date = ev.start.date; f.time = null;
    const days = ev.end?.date ? Math.round((fromKey(ev.end.date) - fromKey(ev.start.date)) / 864e5) : 1;
    if (days > 1) f.days = days;
  }
  else return null;
  return f;
}

// Items made from a Google event get an id built from the event's, so two
// devices that fetch it at the same time end up with one item, not two.
export const newId = g => 'g-' + g;

// Work out what to do. Pure: no network, nothing changed.
// events: Google events listed for [from, to]. Returns lists of operations.
export function plan({ items: all, map, events, from, to, today = from, pushQuests = true, undated = true }) {
  const items = all.map(it => effective(it, today, map[it.id], undated) || it);
  const byG = new Map(events.map(e => [e.id, e]));
  const own = new Map();            // item id -> event, for relinking after a lost map
  for (const e of events) { const id = e.extendedProperties?.private?.outpostId; if (id && e.status !== 'cancelled') own.set(id, e); else if (e.status !== 'cancelled') own.set(newId(e.id), e); }
  const mappedG = new Set(Object.values(map).map(m => m.g));
  const ops = { create: [], update: [], remove: [], pull: [], pullNew: [], dropLocal: [], relink: [], verify: [], forget: [], skip: [] };
  const live = new Set();
  const seen = new Set(events.flatMap(e => [e.id, e.recurringEventId]));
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
    const stale = m.v !== FMT;      // linked before the current look: refresh once
    if (!ev) {
      // Not in the list: could be deleted, or just not listed yet. Ask Google directly before acting.
      // A repeating event is only ever listed as its single days, so it always lands here.
      if (it.repeat) { if (lChanged || stale) ops.update.push({ item: it, g: m.g, h: m.h, force: stale }); }
      else if (inWin || lChanged) ops.verify.push({ item: it, g: m.g, h: m.h, upd: m.upd, lChanged, stale });
      continue;
    }
    if (ev.status === 'cancelled') {
      if (it._float) ops.skip.push(it);                 // removed from Google by hand: stop sending this one
      else if (lChanged) ops.create.push(it);                // edited here after Google deleted it: keep it
      else ops.dropLocal.push(it);
      continue;
    }
    const gChanged = ev.updated !== m.upd;
    if (lChanged || stale) ops.update.push({ item: it, g: m.g, h: m.h, ev, force: stale });
    else if (gChanged && !it.repeat) ops.pull.push({ item: it, ev });
  }
  // map entries whose item is gone: delete in Google
  // (unless it is an old one that was only tidied away here: then just forget the link)
  for (const [id, m] of Object.entries(map)) {
    if (live.has(id)) continue;
    if (m.d ? m.d >= from : seen.has(m.g)) ops.remove.push({ id, g: m.g });
    else ops.forget.push(id);
  }
  // Google events we have never seen
  const removedG = new Set(ops.remove.map(r => r.g));
  const relinked = new Set(ops.relink.map(r => r.ev.id));
  for (const e of events) {
    if (e.status === 'cancelled' || mappedG.has(e.id) || removedG.has(e.id) || relinked.has(e.id)) continue;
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

// Run one sync. `getState()` gives the current state, which is changed in place.
// It is asked again after every network call, because a sync from another device
// may replace the state while this one waits. `mkItem(fields)` builds a new item
// from a Google event (the app fills in region and the rest).
// Returns counts for a toast, or throws AuthError.
export async function sync(token, getState, { mkItem, today, tz = Intl.DateTimeFormat().resolvedOptions().timeZone }) {
  const gcal = () => { const s = getState(); s.gcal ||= {}; s.gcal.map ||= {}; return s.gcal; };
  const cur = id => getState().items.find(i => i.id === id);
  const from = addDays(today, -PAST_DAYS), to = addDays(today, FUTURE_DAYS);
  const events = await listEvents(token, from, to);
  const ops = plan({ items: getState().items, map: gcal().map, events, from, to, today, pushQuests: gcal().quests !== false, undated: gcal().undated !== false });
  const regions = getState().settings.regions;
  const n = { sent: 0, got: 0, removed: 0, refused: 0 };
  const undated = gcal().undated !== false;
  const curE = id => effective(cur(id), today, gcal().map[id], undated);
  const lastDay = it => it.repeat ? it.repeat.end || '9999-12-31' : it.date;
  // `sent` is the item as it was sent, so an edit made meanwhile still counts as new.
  const link = (sent, ev) => { gcal().map[sent.id] = { g: ev.id, upd: ev.updated, h: hashItem(sent), d: lastDay(sent), v: FMT, ...(sent._float ? { u: sent.date } : {}) }; };
  const url = id => `${API}/${encodeURIComponent(id)}`;

  // Older links have no last day yet.
  for (const it of getState().items) { const m = gcal().map[it.id]; if (m && it.date) { m.d = lastDay(it); delete m.u; } }
  for (const id of ops.forget) delete gcal().map[id];
  for (const { item, ev } of ops.relink) {
    if (item.id === newId(ev.id)) link(item, ev);
    else ops.update.push({ item, g: (item.repeat && ev.recurringEventId) || ev.id, h: '', ev });
  }
  for (const v of ops.verify) {
    const r = await call(token, 'GET', url(v.g));
    if (r.gone || r.status === 'cancelled') (v.item._float ? ops.skip : v.lChanged ? ops.create : ops.dropLocal).push(v.item);
    else if (v.lChanged || v.stale) ops.update.push({ ...v, ev: r, force: v.stale });
    else if (r.updated !== v.upd) ops.pull.push({ item: v.item, ev: r });
  }
  const create = async it => {
    const sent = structuredClone(it);
    link(sent, await call(token, 'POST', API, toEvent(sent, regions, tz))); n.sent++;
  };
  for (const { id } of ops.skip) { const it = cur(id); if (it) it.noCal = true; delete gcal().map[id]; }
  for (const { id } of ops.create) { const it = curE(id); if (it?.date) await create(it); }
  for (const { item, g, h, ev: known, force } of ops.update) {
    const it = curE(item.id);
    if (!it?.date) continue;
    const sent = structuredClone(it), body = toPatch(sent, h, regions, tz, known, force);
    if (!Object.keys(body).length) { link(sent, { id: g, updated: gcal().map[it.id]?.upd ?? known?.updated }); continue; }
    try {
      const ev = await call(token, 'PATCH', url(g), body);
      if (ev.gone) await create(sent); else { link(sent, ev); n.sent++; }
    } catch (e) {
      // Someone else's event we may not change: keep the edit here and move on.
      if (e.code !== 'gcal/forbidden' || !known) throw e;
      link(sent, known); n.refused++;
    }
  }
  for (const { id, g } of ops.remove) {
    await call(token, 'DELETE', url(g));
    delete gcal().map[id]; n.removed++;
  }
  // From here on nothing waits for the network.
  for (const { item, ev } of ops.pull) {
    const f = fromEvent(ev), it = cur(item.id);
    if (!f || !it || hashItem(curE(item.id) || it) !== hashItem(item)) continue;
    // an undated item stays undated unless the event was moved to another day in Google
    const floating = !it.date && f.date === gcal().map[it.id]?.u && (f.time ?? null) === null;
    if (floating) { delete f.date; delete f.time; }
    if (ev.extendedProperties?.private?.outpostId) {
      // we put the region's name on the first line when we sent it
      const [first, ...rest] = f.notes.split('\n');
      if (regions.some(r => r.name === first)) f.notes = rest.join('\n');
    }
    for (const k of ['title', 'date', 'time', 'notes', 'place']) if (!(floating && (k === 'date' || k === 'time'))) it[k] = f[k] ?? (k === 'time' ? null : '');
    for (const k of ['dur', 'days']) if (f[k]) it[k] = f[k]; else delete it[k];
    // a quest keeps its done mark if Google's title still carries the check
    if (isQuest(it)) it.done = /✓\s*$/.test(ev.summary || '') ? true : it.done;
    link(curE(it.id) || it, ev); n.got++;
  }
  for (const { id } of ops.dropLocal) {
    const s = getState();
    s.items = s.items.filter(i => i.id !== id);
    delete gcal().map[id]; n.removed++;
  }
  for (const { ev, f } of ops.pullNew) {
    const it = { ...mkItem(f), id: newId(ev.id) };
    if (!cur(it.id)) getState().items.push(it);
    link(it, ev); n.got++;
  }
  gcal().last = Date.now();
  return n;
}
