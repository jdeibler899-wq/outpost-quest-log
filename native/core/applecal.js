// Two-way sync between dated quests and Apple Calendar. Pure: Swift reads the
// events, this decides what changes, and Swift writes what comes back.
//
// Calendars: 'main' (red) and 'side' (blue) hold quests, 'other' holds dated
// events and reminders, and 'default' is where the person's own new events go.
// An event Outpost made carries its quest's id (`own`); others are known by
// `ref`, which is the same on every device.
//
// state.acal.map {itemId: {h, s, ref, c, d}} remembers what both sides last
// agreed on. It holds no times of writing, so two devices never disagree about
// it, and it syncs with the rest of the state.
//
// Nothing is removed here just because an event is missing: this device must
// have seen it before (`seen`), or a calendar that hasn't downloaded yet would
// empty the quest log.

import { addDays } from '../../js/dates.js';
import { reschedule } from '../../js/game.js';

export const PAST_DAYS = 30, FUTURE_DAYS = 120;
const isQuest = it => it.type === 'main' || it.type === 'side';
const home = it => isQuest(it) ? it.type : 'other';
const bare = s => String(s || '').replace(/\s*✓$/, '').trim();

// The quest as its event should look.
function want(it, cal) {
  return {
    cal, title: it.title + (it.done && !it.repeat && isQuest(it) ? ' ✓' : ''),
    date: it.date, time: it.time || null,
    dur: it.time ? it.dur || (it.type === 'event' ? 60 : 15) : null,
    days: it.time ? null : it.days || 1,
    notes: it.notes || '', place: it.place || '', repeat: it.repeat || null,
  };
}
const sig = e => JSON.stringify([e.cal, e.title, e.date, e.time || null, e.time ? e.dur : e.days || 1, e.notes || '', e.place || '']);
const same = (it, e) => bare(it.title).toLowerCase() === bare(e.title).toLowerCase()
  && (!it.date || it.date === e.date && (it.time || null) === (e.time || null));

// Changes `state` in place and returns the events to write or remove.
export function calendarPlan(state, { events, seen, calendars, today }, mkItem) {
  state.acal ||= { map: {} };
  const map = state.acal.map, writes = [];
  const from = addDays(today, -PAST_DAYS), to = addDays(today, FUTURE_DAYS);
  const seenSet = new Set(seen), here = new Set(calendars);

  // two devices can both make an event before hearing of each other: keep one
  const own = new Map(), refs = new Map();
  for (const e of [...events].sort((a, b) => String(a.ref).localeCompare(String(b.ref)) || a.date.localeCompare(b.date))) {
    if (!e.own) { if (!refs.has(e.ref)) refs.set(e.ref, e); continue; }
    const kept = own.get(e.own);
    if (!kept) own.set(e.own, e);
    else if (kept.ref !== e.ref && !writes.some(w => w.ref === e.ref)) writes.push({ op: 'delete', ref: e.ref });
  }

  // an event brought in from another calendar that turns out to be a quest we
  // already have (the website's copies in a Google calendar): drop the extra one
  const twins = state.items.filter(it => it.id.startsWith('g-') && state.items.some(q => !q.id.startsWith('g-') && same(q, it)));
  for (const it of twins) delete map[it.id];
  state.items = state.items.filter(it => !twins.includes(it));
  for (const it of twins) (state.deleted ||= {})[it.id] = Date.now();

  const dropped = new Set();
  for (const it of state.items) {
    const m = map[it.id];
    const e = own.get(it.id) || (m?.ref ? refs.get(m.ref) : it.id.startsWith('g-') ? refs.get(it.id.slice(2)) : null);
    if (!it.date || it.type === 'review') {
      if (m) { if (e?.own) writes.push({ op: 'delete', ref: e.ref }); delete map[it.id]; }
      continue;
    }
    const key = e ? (e.own || e.ref) : m?.ref || it.id;
    const cal = m?.ref || (e && !e.own) ? 'default' : home(it);
    const mine = want(it, cal), h = JSON.stringify(mine);
    const link = (s, ref) => { map[it.id] = { h, s, c: cal, d: it.date, ...(ref ? { ref } : {}) }; };
    const write = (op, ref) => {
      writes.push({ op, own: ref ? null : it.id, ref: e?.ref || null, event: mine });
      link(sig(mine), ref);
    };
    if (!e) {
      if (!here.has(cal) || it.date < from || it.date > to) continue;
      if (!m) { if (cal !== 'default') write('create'); }
      else if (seenSet.has(key) && !it.repeat) {
        // it was here and now it isn't: removed in Calendar, unless edited here since
        if (h !== m.h && cal !== 'default') write('create'); else { dropped.add(it.id); delete map[it.id]; }
      }
      continue;
    }
    const ref = e.own ? null : e.ref;
    if (!m) { if (sig(e) === sig(mine)) link(sig(e), ref); else write('update', ref); }
    else if (h !== m.h) write('update', ref);
    else if (sig(e) !== m.s && !it.repeat) {
      // changed in Calendar
      reschedule(it, e.date, e.time || null, today);
      it.title = bare(e.title) || it.title;
      it.notes = e.notes || '';
      if (e.place || it.place) { if (e.place !== it.place) delete it.geo; it.place = e.place || ''; }
      if (e.time) { if (e.dur !== mine.dur) it.dur = e.dur; delete it.days; }
      else { delete it.dur; if (e.days > 1) it.days = e.days; else delete it.days; }
      if (e.cal === 'main' || e.cal === 'side') { if (isQuest(it)) it.type = e.cal; }
      map[it.id] = { h: JSON.stringify(want(it, cal)), s: sig(e), c: cal, d: it.date, ...(ref ? { ref } : {}) };
    }
  }
  state.items = state.items.filter(it => !dropped.has(it.id));

  // quests deleted here take their events with them; events from the person's
  // own calendar stay, so clearing Outpost never empties their calendar
  const ids = new Set(state.items.map(i => i.id));
  for (const [id, e] of own) if (!ids.has(id) && state.deleted?.[id]) writes.push({ op: 'delete', ref: e.ref });
  for (const id of Object.keys(map)) if (!ids.has(id)) delete map[id];

  // events made in Calendar
  const linked = new Set(Object.values(map).map(m => m.ref).filter(Boolean));
  for (const e of refs.values()) {
    const id = 'g-' + e.ref;
    if (linked.has(e.ref) || ids.has(id) || state.deleted?.[id] || e.date < from || e.date > to) continue;
    if (e.cal === 'default' && state.items.some(it => same(it, e))) continue;
    const it = mkItem({ title: bare(e.title) || '(no title)', type: e.cal === 'main' || e.cal === 'side' ? e.cal : 'event', date: e.date, time: e.time || null, notes: e.notes || '', place: e.place || null });
    it.id = id;
    if (e.time) it.dur = e.dur; else if (e.days > 1) it.days = e.days;
    state.items.push(it); ids.add(id);
    const cal = e.cal === 'default' ? 'default' : home(it), mine = want(it, cal);
    map[id] = { h: JSON.stringify(mine), s: sig(e), c: cal, d: it.date, ref: e.ref };
  }
  return writes;
}
