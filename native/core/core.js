// The part of Outpost the iPhone and Mac apps share with the website.
//
// The native apps run this file in JavaScriptCore. It holds the state and uses
// the website's own modules for scoring, sorting, repeats, undo and merging, so
// the same action gives the same result everywhere. It has no screen, storage
// or network of its own: Swift draws what these functions return, saves dump()
// to disk, and hands in copies that arrive from other devices.
//
// Every function takes and returns plain JSON values. Build it into
// native/Outpost/Resources/core.js with `npm run build:native`.

import './url.js';
import { calendarPlan } from './applecal.js';
import { dayKey, addDays, fromKey, fmtDay, fmtTime, fmtHour, dowName, pad } from '../../js/dates.js';
import { sortInput, parseChunk } from '../../js/parser.js';
import { RULES, TYPES, DEFAULT_REGIONS, newState, levelInfo, missCost, complete, habitCheck, fortify, rollover, weekReport, weekSummaryText, today, isOverdue, pickBonus, areaName, itemsOn, reschedule, comingUp } from '../../js/game.js';
import { viewDays, viewTitle, step, hourRange, lanes, toMin, longDay } from '../../js/planner.js';
import { describe, track, grid, cleanRule, occursOn } from '../../js/repeat.js';
import { undoStep } from '../../js/undo.js';
import { stamp, merge, RECORDS } from '../../js/sync.js';
import * as lists from '../../js/lists.js';
import { alertsBetween, LEADS } from '../../js/notify.js';
import { mapsUrl, parseMapsLink } from '../../js/places.js';
import { parseLinks, linksText } from '../../js/links.js';
import { visible } from '../../js/inbox.js';
import { rankFor } from '../../js/feel.js';

let state = newState();
let snapshot = null;           // the last saved copy, to see what changed
let committed = null;          // JSON of the state after the last commit
let undoStack = [];
let seen = null;               // level, raids and perks at the last look

const clone = v => JSON.parse(JSON.stringify(v));
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);
// Two copies with the same content count as equal whatever order their lists are
// in and whenever they were saved. Otherwise two devices that agree would keep
// sending each other the same quests in a different order.
const byId = (a, b) => (String(a.id) < String(b.id) ? -1 : 1);
const essence = ({ savedAt: _, ...s }) => canon({ ...s, ...Object.fromEntries([...RECORDS, 'log'].map(k => [k, [...s[k]].sort(byId)])) });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const now = () => new Date();
const tday = () => today(state, now());
const find = id => state.items.find(i => i.id === id);
const byTime = (a, b) => (a.time || '00:00').localeCompare(b.time || '00:00');
const regionName = id => { const r = state.settings.regions.find(x => x.id === id); return r ? areaName(r) : ''; };

// Fill in what an older or partial save lacks (the same steps as js/app.js).
function migrate(s) {
  if (!s || s.v !== 1) return null;
  const base = newState();
  s.settings = { ...base.settings, ...s.settings };
  if (!Array.isArray(s.settings.regions) || !s.settings.regions.length) s.settings.regions = DEFAULT_REGIONS.map(r => ({ ...r }));
  s.settings.notify ||= { on: false, lead: 10 };
  s.stats = { ...base.stats, ...s.stats };
  s.gcal ||= { map: {} }; s.gcal.map ||= {};
  s.items ||= []; s.habits ||= []; s.lists ||= []; s.listItems ||= []; s.suggestions ||= []; s.applied ||= {}; s.history ||= {}; s.log ||= [];
  return s;
}

// ---------- saving ----------
function adopt(s) { state = s; snapshot = clone(s); committed = JSON.stringify(s); }
function keep() { followUps(); stamp(snapshot, state); snapshot = clone(state); committed = JSON.stringify(state); }

export function load(json) {
  let s = null;
  try { s = migrate(JSON.parse(json || 'null')); } catch {}
  adopt(s || migrate(newState()));
  undoStack = [];
  seen = marks();
  // the first copy on this device has nothing to compare with
  if (!s) snapshot = null;
  return { fresh: !s };
}
export const dump = () => JSON.stringify(state);

// What a change did: a message, whether it can be undone, and how it felt.
function commit(msg, { undoable = true, feel = null, show = null } = {}) {
  const before = committed;
  keep();
  if (undoable && before && before !== committed) { undoStack.push({ before, after: committed }); if (undoStack.length > 30) undoStack.shift(); }
  const big = milestone();
  return { message: [msg, big?.text].filter(Boolean).join('. ') || null, undo: undoable && undoStack.length > 0 && before !== committed, feel: big?.feel || feel, show };
}
const nothing = (message = null) => ({ message, undo: false, feel: null, show: null });

export const canUndo = () => undoStack.length > 0;
export function undo() {
  const prev = undoStack.pop();
  if (!prev) return nothing('Nothing to undo');
  state = undoStep(state, JSON.parse(prev.before), JSON.parse(prev.after));
  keep();
  seen = marks();
  return { ...nothing('Undone'), feel: 'undo' };
}

const marks = () => ({ level: levelInfo(state.stats.xp).level, raids: state.log.filter(l => l.kind === 'raid').length, perks: state.habits.filter(h => h.earned).length });
function milestone() {
  const m = marks(), was = seen;
  seen = m;
  if (!was) return null;
  if (m.raids > was.raids) return { feel: 'alarm', text: `Raid: you lost ${RULES.raidHappiness} happiness and a quarter of your scrip` };
  if (m.level > was.level) return { feel: 'level', text: `Level ${m.level} reached: ${rankFor(m.level)}` };
  if (m.perks > was.perks) {
    const h = state.habits.filter(x => x.earned).sort((a, b) => (b.earned > a.earned ? 1 : -1))[0];
    if (h) return { feel: 'level', text: `Perk earned: ${h.perk}` };
  }
  return null;
}

// ---------- upkeep: comes back a set time after it was last finished ----------
const UNITS = { day: 1, week: 7, month: 1, year: 12 };
const againRule = a => a && UNITS[a.unit] ? { every: Math.min(999, Math.max(1, Math.round(a.every) || 1)), unit: a.unit } : null;
function after(day, { every, unit }) {
  if (unit === 'day' || unit === 'week') return addDays(day, every * UNITS[unit]);
  const d = fromKey(day), m = d.getMonth() + every * UNITS[unit];
  return dayKey(new Date(d.getFullYear(), m, Math.min(d.getDate(), new Date(d.getFullYear(), m + 1, 0).getDate())));
}
const againText = ({ every, unit }) => `${every} ${unit}${every === 1 ? '' : 's'} after you finish`;
// A finished upkeep quest leaves its next copy. Both devices give it the same id.
// Marking it not finished takes that copy back.
function followUps() {
  for (const it of [...state.items]) {
    if (it.spawned && !it.done) {
      const next = find(it.spawned);
      if (next && !next.done) state.items = state.items.filter(i => i !== next);
      delete it.spawned;
    } else if (it.again && it.done && !it.spawned) {
      const day = it.doneDay || tday(), id = `${it.id.split('~')[0]}~${day}`;
      it.spawned = id;
      if (find(id)) continue;
      const next = { ...clone(it), id, date: after(day, it.again), done: false, doneDay: null, doneAt: null, reward: null, penalized: null, created: Date.now() };
      delete next.updated; delete next.spawned;
      state.items.push(next);
    }
  }
}

// ---------- the Suggested list ----------
// What Claude or an automation puts forward. Keeping or dismissing one leaves
// only its id behind, so the same source is never suggested again.
const pending = () => state.suggestions.filter(s => !s.answered).sort((a, b) => (a.created || 0) - (b.created || 0));
const suggestedRow = s => ({ id: s.id, title: s.title, type: s.type || 'side', link: s.link || null, notes: s.notes || '',
  when: s.date ? [fmtDay(s.date), s.time && fmtTime(s.time)].filter(Boolean).join(' ') : s.time ? fmtTime(s.time) : '' });
function answer(id, how) {
  const i = state.suggestions.findIndex(s => s.id === id && !s.answered);
  if (i < 0) return null;
  const s = state.suggestions[i];
  state.suggestions[i] = { id, answered: Date.now(), state: how };
  return s;
}
export function keepSuggestion(id) {
  const s = answer(id, 'kept');
  if (!s) return nothing();
  if (!find(`q:${id}`)) {
    const it = newItem({ title: s.title, type: s.type || 'side', region: state.settings.regions[0].id, date: s.date || null, time: s.time || null, notes: s.notes || '', links: s.link ? parseLinks(s.link) : null });
    state.items.push({ ...it, id: `q:${id}` });
  }
  pickBonus(state, tday());
  return commit(`${s.title} added`, { feel: 'done' });
}
export function dismissSuggestion(id) {
  return answer(id, 'dismissed') ? commit('Dismissed') : nothing();
}

// ---------- copies from other devices ----------
// Merge a synced copy into this one. `first` is true the first time this device
// meets the account: whatever was set up here before signing in is then the
// older side, so a new device can't replace synced settings, points or a reset.
export function mergeRemote(json, first = false) {
  const theirs = migrate(JSON.parse(json));
  if (!theirs) return { changed: false };
  const was = essence(state), mine = clone(state);
  if (essence(theirs) === was) return { changed: false };
  if (first) {
    mine.settingsAt = 0;
    delete mine.resetAt;
    if (mine.savedAt) mine.savedAt = Math.min(mine.savedAt, (theirs.savedAt || 1) - 1);
    // A reset made before this device joined must not drop what is only here.
    if (theirs.resetAt) for (const k of RECORDS) for (const r of mine[k]) r.updated = Math.max(r.updated || 0, theirs.resetAt + 1);
  }
  const merged = migrate(clone(merge(mine, theirs)));
  adopt(merged);
  pickBonus(state, tday());
  keep();
  seen = marks();
  return { changed: essence(state) !== was };
}
// Does the synced copy already hold everything this device has?
export const matches = json => { try { return essence(migrate(JSON.parse(json))) === essence(state); } catch { return false; } };
export const savedAt = () => state.savedAt || 0;
export const hasData = () => !!(state.log.length || RECORDS.some(k => state[k].length));

// ---------- day end ----------
export const dayOver = () => state.lastDay < tday();
export function closeDays() {
  const ev = rollover(state, now());
  if (JSON.stringify(state) === committed) return nothing();
  const r = commit(null, { undoable: false });
  const missed = ev.length ? (ev.length === 1 ? ev[0] : `${ev[0]} and ${ev.length - 1} more`) : null;
  return { ...r, message: [missed, r.message].filter(Boolean).join('. ') || null };
}

// ---------- quests, as the screens show them ----------
function row(it, extra = {}) {
  const t = it.repeat && track(it, tday());
  return {
    id: it.id, occ: it.occ || null, title: it.title, type: it.type,
    typeName: it.type === 'review' ? '' : bonusId() === it.id ? 'Bonus quest' : TYPES[it.type] || '',
    area: regionName(it.region), date: it.date || null, clock: it.time ? fmtTime(it.time) : '', time: '', next: '', done: !!it.done,
    repeats: it.repeat ? describe(it.repeat, it.date) + (t.streak > 1 ? `, ${t.streak} in a row` : '') : it.again ? againText(it.again) : '',
    place: it.place || '', placeUrl: it.place ? mapsUrl(it.place, it.geo) : '', links: it.links || [],
    moveTo: null, moveLabel: '', ...extra,
  };
}
const bonusId = () => { const b = state.bonus; return b?.day === tday() && b.accepted && find(b.itemId) ? b.itemId : null; };

// Minutes into the game day: after midnight but before the day ends counts as late evening.
function nowMins(day) { const n = now(); return n.getHours() * 60 + n.getMinutes() + (dayKey(n) === day ? 0 : 24 * 60); }
function untilText(mins) {
  if (mins < 1) return 'now';
  if (mins < 60) return `in ${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return `in ${h} hr${m ? ` ${m} min` : ''}`;
}
function dayPlan(day) {
  const mins = nowMins(day), list = itemsOn(state, day), bonus = bonusId() && find(bonusId());
  if (bonus && !list.includes(bonus) && (!bonus.done || bonus.doneDay === day)) list.push(bonus);
  const older = state.items.filter(i => isOverdue(i, day)).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const finishedElse = state.items.filter(i => !i.repeat && i.done && i.doneDay === day && !list.includes(i));
  const past = i => i.time && toMin(i.time) < mins - 5;
  const late = [...older, ...list.filter(i => !i.done && i.type !== 'event' && past(i)).sort(byTime)];
  const over = [...list.filter(i => i.done || (i.type === 'event' && i.time && toMin(i.time) + (i.dur || 60) < mins)), ...finishedElse].sort(byTime);
  const open = list.filter(i => !late.includes(i) && !over.includes(i))
    .sort((a, b) => (!a.time - !b.time) || byTime(a, b) || ((a.type !== 'main') - (b.type !== 'main')));
  const next = open.find(i => i.time && toMin(i.time) >= mins - 5) || null;
  return { late, over, open, next, mins };
}
const undatedQuests = () => state.items.filter(i => i.type !== 'review' && !i.repeat && !i.done && !i.date && i.id !== bonusId())
  .sort((a, b) => (a.type !== 'main') - (b.type !== 'main'));
const lateTime = (i, day) => i.date === day || i.occ ? fmtTime(i.time) : i.date === addDays(day, -1) ? 'Yesterday' : fmtDay(i.date);
function lateRow(i, day) {
  const to = i.repeat ? null : i.date < day ? day : addDays(day, 1);
  return row(i, { time: lateTime(i, day), moveTo: to, moveLabel: to ? `Move to ${to === day ? 'today' : 'tomorrow'}` : '' });
}

export function todayView() {
  const day = tday(), p = dayPlan(day);
  return {
    day, title: longDay(day),
    late: p.late.map(i => lateRow(i, day)),
    review: state.items.filter(i => i.type === 'review').map(i => row(i)),
    open: p.open.map(i => row(i, { time: i.time ? fmtTime(i.time) : 'Any time', next: i === p.next ? untilText(toMin(i.time) - p.mins) : '' })),
    finished: p.over.map(i => row(i, { time: i.time ? fmtTime(i.time) : '' })),
    undated: undatedQuests().map(i => row(i)),
    suggested: pending().map(suggestedRow),
    habits: state.habits.map(h => ({ id: h.id, name: h.name, done: h.days.includes(day) })),
  };
}

// Later days, as the Upcoming page shows them.
export function upcomingView() {
  const t = tday();
  return comingUp(state, t).map(d => ({ day: d.day, title: d.day === addDays(t, 1) ? 'Tomorrow' : longDay(d.day), quests: d.items.map(i => row(i, { time: i.time ? fmtTime(i.time) : 'Any time' })) }));
}

// ---------- lists ----------
export function listsView(id) {
  const all = lists.listsInOrder(state), list = all.find(l => l.id === id) || all[0];
  return { lists: all.map(l => ({ id: l.id, name: l.name })), current: list?.id || null,
    items: list ? lists.entries(state, list.id).map(i => ({ id: i.id, text: i.text, done: !!i.done })) : [],
    open: list ? lists.openText(state, list.id) : '' };
}
export function addList(name) {
  const l = lists.addList(state, name);
  return l ? { ...commit(null), show: l.id } : nothing();
}
export const renameList = (id, name) => lists.renameList(state, id, name) ? commit('List renamed') : nothing();
export function deleteList(id) {
  const l = state.lists.find(x => x.id === id);
  if (!l) return nothing();
  lists.deleteList(state, id);
  return commit(`Deleted ${l.name}`);
}
export const addEntries = (id, text) => lists.addEntries(state, id, text) ? commit(null) : nothing();
export function toggleEntry(id) {
  const i = lists.toggleEntry(state, id);
  return i ? commit(null, { feel: i.done ? 'done' : 'undo' }) : nothing();
}
export function removeEntry(id) { lists.removeEntry(state, id); return commit('Item deleted'); }
export function clearChecked(id) { lists.clearChecked(state, id); return commit('Checked items cleared'); }

// ---------- Claude (the Mac app's connector, tools/outpost-claude.mjs) ----------
// What Claude may see: quests still open or finished this week, and the lists.
export function claudeSnapshot() {
  const t = tday(), since = addDays(t, -7);
  return {
    today: t,
    quests: state.items.filter(i => i.type !== 'review' && (!i.done || (i.doneDay || '') >= since))
      .map(i => ({ id: i.id, title: i.title, type: i.type, date: i.date || null, time: i.time || null, done: !!i.done, notes: i.notes || '', ...(i.repeat ? { repeats: describe(i.repeat, i.date) } : i.again ? { repeats: againText(i.again) } : {}) })),
    sourceIds: state.suggestions.filter(s => s.id.startsWith('s:')).map(s => s.id.slice(2)),
    suggested: pending().map(s => ({ id: s.id, title: s.title, type: s.type || 'side', date: s.date || null, time: s.time || null, notes: s.notes || '', link: s.link || null, source: s.source || null })),
    lists: lists.listsInOrder(state).map(l => ({ id: l.id, name: l.name, items: lists.entries(state, l.id).map(e => ({ id: e.id, text: e.text, done: !!e.done })) })),
  };
}
const DAY = /^\d{4}-\d{2}-\d{2}$/, CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/, KINDS = ['main', 'side', 'event', 'reminder'];
function claudeFields(o) {
  const out = {};
  if (o.title !== undefined) { if (!String(o.title).trim()) throw new Error('title is empty'); out.title = String(o.title).trim(); }
  if (o.type !== undefined) { if (!KINDS.includes(o.type)) throw new Error(`type must be one of ${KINDS.join(', ')}`); out.type = o.type; }
  if (o.date !== undefined) { if (o.date !== null && !(DAY.test(o.date) && dayKey(fromKey(o.date)) === o.date)) throw new Error('date must be a real day, YYYY-MM-DD'); out.date = o.date; }
  if (o.time !== undefined) { if (o.time !== null && !CLOCK.test(o.time)) throw new Error('time must be HH:MM, 24-hour'); out.time = o.time; }
  if (o.notes !== undefined) out.notes = String(o.notes);
  return out;
}
// `ctx` is given for a change from the connector, which both devices may carry
// out before they next sync: the ids and times come from the change, so the two
// results merge into one.
function claudeOne(o, ctx) {
  const newId = () => ctx?.id || uid();
  const touched = r => { if (ctx) r.updated = Math.max(ctx.at, (r.updated || 0) + 1); return r; };
  const added = () => !!ctx && (!!state.deleted?.[ctx.id] || state.items.some(i => i.id === ctx.id));
  const quest = () => { const it = find(o.id); if (!it) throw new Error('no quest with that id'); return it; };
  const list = () => {
    const name = String(o.list || '').trim().toLowerCase(), l = state.lists.find(x => x.id === o.list || x.name.toLowerCase() === name);
    if (!l) throw new Error('no list with that name');
    return l;
  };
  const entry = () => { const e = state.listItems.find(x => x.id === o.id); if (!e) throw new Error('no list item with that id'); return e; };
  switch (o.op) {
    case 'add': {
      const f = claudeFields(o);
      if (!f.title) throw new Error('title is missing');
      if (added()) return { id: ctx.id, already: true };
      const it = newItem({ type: 'side', region: state.settings.regions[0].id, date: null, time: null, ...f });
      if (ctx) Object.assign(it, { id: ctx.id, created: ctx.at });
      state.items.push(touched(it));
      return { id: it.id };
    }
    case 'suggest': {
      const f = claudeFields(o);
      if (!f.title) throw new Error('title is missing');
      const source = String(o.sourceId || o.source || '').trim(), id = `s:${source || newId()}`;
      if (state.suggestions.some(s => s.id === id)) return { id, already: true };
      const link = String(o.link || '').trim();
      if (link && !/^https?:\/\/\S+$/i.test(link)) throw new Error('link must start with http:// or https://');
      const more = Object.fromEntries(Object.entries({ ...f, link, source }).filter(([, v]) => v));
      state.suggestions.push(touched({ id, ...more, created: ctx?.at || Date.now() }));
      return { id };
    }
    case 'update': {
      const it = quest(), { date, time, ...rest } = claudeFields(o);
      if (date !== undefined || time !== undefined) reschedule(it, date, time, tday());
      Object.assign(it, rest);
      return { id: touched(it).id };
    }
    case 'done': {
      // counted for the day Claude was asked, and never twice
      const it = quest(), when = ctx ? new Date(Math.min(ctx.at, Date.now())) : now(), day = today(state, when);
      if (it.repeat ? it.hits?.[day] : it.done) return { id: it.id, already: true };
      complete(state, it.id, when, it.repeat ? day : null, ctx?.log);
      if (ctx && it.repeat && !it.hits?.[day]) throw new Error('that quest isn’t due that day');
      touched(it);
      return { id: it.id };
    }
    case 'remove': { const it = quest(); state.items = state.items.filter(i => i !== it); return { id: it.id }; }
    case 'addList': {
      const name = String(o.name || '').trim().toLowerCase();
      let l = state.lists.find(x => x.name.toLowerCase() === name);
      if (!l && !added()) {
        l = lists.addList(state, o.name);
        if (!l) throw new Error('name is missing');
        if (ctx) touched(Object.assign(l, { id: ctx.id, created: ctx.at }));
      }
      return { id: l?.id || ctx.id };
    }
    case 'addItems': {
      const l = list(), from = state.listItems.length;
      if (!lists.addEntries(state, l.id, [].concat(o.items || []).join('\n'))) throw new Error('items are missing');
      if (ctx) {
        const fresh = state.listItems.splice(from);
        fresh.forEach((e, k) => {
          const id = `${ctx.id}-${k}`;
          if (!state.deleted?.[id] && !state.listItems.some(x => x.id === id)) state.listItems.push(touched(Object.assign(e, { id, created: ctx.at + k })));
        });
      }
      return { id: l.id };
    }
    case 'checkItem': { const e = entry(); e.done = o.done !== false; return { id: touched(e).id }; }
    case 'removeItem': { const e = entry(); lists.removeEntry(state, e.id); return { id: e.id }; }
    default: throw new Error('unknown op');
  }
}
// One request is one step in Undo. A change that fails leaves the others in place.
const DAY_MS = 864e5, KEPT = 30 * DAY_MS;

// Changes waiting at the connector: [{id, at, ops}]. Each is carried out once,
// however often and on whichever device it arrives. One that names something
// this device doesn't have yet is left unanswered for a day, so a device that
// is behind doesn't report it as failed.
export function remoteApply(changes) {
  const answers = [], t = Date.now();
  let made = 0;
  state.applied ||= {};
  for (const [id, a] of Object.entries(state.applied)) if (t - a.at > KEPT) delete state.applied[id];
  for (const change of Array.isArray(changes) ? changes : []) {
    if (!change?.id || !Array.isArray(change.ops)) continue;
    const at = Number(change.at) || t;
    if (state.applied[change.id]) { answers.push({ id: change.id, results: state.applied[change.id].results }); continue; }
    const before = clone(state);
    let wait = false;
    const results = change.ops.slice(0, 100).map((o, n) => {
      try {
        if (o?.op === 'remove' || o?.op === 'removeItem') throw new Error('unknown op');
        return { ok: true, ...claudeOne(o || {}, { id: `c-${change.id}-${n}`, log: `c:${change.id}:${n}`, at }) };
      } catch (e) {
        if (/^no (quest|list|list item) /.test(e.message) && !state.deleted?.[o.id] && t - at < DAY_MS) wait = true;
        return { ok: false, error: e.message };
      }
    });
    if (wait) { state = before; continue; }
    made += results.filter(r => r.ok && !r.already).length;
    state.applied[change.id] = { at: t, results };
    answers.push({ id: change.id, results });
  }
  if (!answers.length) return { answers };
  pickBonus(state, tday());
  return { answers, ...commit(made ? `Claude made ${made === 1 ? 'a change' : `${made} changes`}` : null, { undoable: made > 0 }) };
}

export function claudeApply(ops) {
  const results = (Array.isArray(ops) ? ops : []).slice(0, 100).map(o => {
    try { return { ok: true, ...claudeOne(o || {}) }; } catch (e) { return { ok: false, error: e.message }; }
  });
  const n = results.filter(r => r.ok && !r.already).length;
  if (!n) return { results };
  pickBonus(state, tday());
  return { results, ...commit(`Claude made ${n === 1 ? 'a change' : `${n} changes`}`) };
}

const TYPE_ORDER = { main: 0, side: 1, event: 2, reminder: 3 };
export function calendarView(view, day) {
  const t = tday(), days = viewDays(view, day), n = now(), nowDay = dayKey(n), mins = n.getHours() * 60 + n.getMinutes();
  const per = days.map(k => itemsOn(state, k).sort(byTime)), month = day.slice(0, 7);
  const [from, to] = view === 'month' ? [0, 24] : hourRange(per.flat().filter(i => i.time), days.includes(nowDay) ? [mins] : []);
  return {
    title: viewTitle(view, day), today: t, from, to,
    hours: Array.from({ length: to - from }, (_, i) => fmtHour(from + i).replace(':00', '')),
    days: days.map((k, i) => ({
      key: k, name: dowName(k), number: +k.slice(8), label: longDay(k), isToday: k === t, inMonth: k.slice(0, 7) === month,
      nowMinute: k === nowDay ? mins : null,
      anyTime: view === 'month' ? [] : per[i].filter(x => !x.time).map(x => row(x)),
      blocks: view === 'month' ? [] : lanes(per[i].filter(x => x.time)).map(b => ({ quest: row(b.it), start: b.start, end: b.end, lane: b.lane, lanes: b.lanes })),
      all: view === 'month' ? [...per[i]].sort((a, b) => a.done - b.done || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || byTime(a, b)).map(x => row(x)) : [],
    })),
    late: dayPlan(t).late.filter(i => !days.includes(i.occ || i.date)).map(i => lateRow(i, t)),
    undated: undatedQuests().map(i => row(i)),
  };
}
export const calendarStep = (view, day, dir) => step(view, day, dir);

export function progressView() {
  const r = weekReport(state, now()), s = state.stats, lv = levelInfo(s.xp), day = r.day;
  const b = state.bonus?.day === day && !state.bonus.accepted && find(state.bonus.itemId);
  const cell = (d, due, on) => ({ day: d, name: dowName(d), label: fmtDay(d), due, done: on, future: d > day });
  const reps = state.items.filter(i => i.repeat && i.date <= day && !(i.repeat.end && i.repeat.end < r.start));
  return {
    happiness: s.happiness, happy: r.days.map((d, i) => ({ day: d, name: dowName(d), value: r.happy[i] })),
    missCost: missCost(s.missStreak),
    level: lv.level, rank: rankFor(lv.level), xpInto: lv.into, xpNeed: lv.need,
    threat: s.threat, raidAt: RULES.raidAt, scrip: s.scrip, fortifyCost: RULES.fortifyCost, fortifyAmount: RULES.fortifyAmount,
    canFortify: s.threat > 0 && s.scrip >= RULES.fortifyCost,
    bonus: b ? { title: b.title, xp: RULES.reward.bonus.xp } : null,
    habits: state.habits.map(h => ({ id: h.id, title: h.name, note: h.earned ? `${h.perk} earned` : `${h.days.length} of ${RULES.perkDays} days to ${h.perk}`, week: r.days.map(d => cell(d, true, h.days.includes(d))) })),
    repeats: reps.map(it => { const t = track(it, day); return { id: it.id, title: it.title, note: t.streak > 1 ? `${t.streak} in a row` : describe(it.repeat, it.date), week: r.days.map(d => cell(d, occursOn(it.repeat, it.date, d), !!it.hits?.[d])) }; }),
    weekText: r.mains ? `${r.mainsDone} of ${r.mains} main quest${r.mains === 1 ? '' : 's'} done` : 'No main quests',
    points: [['Main quest', 'main'], ['Side quest', 'side'], ['Bonus quest', 'bonus'], ['Event', 'event'], ['Reminder', 'reminder'], ['Habit', 'habit']].map(([name, k]) => ({ name, ...RULES.reward[k] })),
    pointsNotes: [
      `A missed main quest costs ${RULES.missBase} to ${RULES.missMax} happiness and adds ${RULES.threatPerMiss} threat. Finishing it late pays half.`,
      `At ${RULES.raidAt} threat a raid takes ${RULES.raidHappiness} happiness and a quarter of your scrip, and threat starts again at 0.`,
    ],
  };
}
export const weekForClaude = () => weekSummaryText(state, now()) + '\n\nPlease help me plan next week: which main quests to put on which days, what to move or drop, and one or two habits to focus on. Keep it short and give me lines I can paste back into the add box, like "send report by fri 5".';

// The last 16 weeks of a habit or a repeating quest.
export function historyOf(kind, id) {
  const day = tday();
  if (kind === 'habit') { const h = state.habits.find(x => x.id === id), set = new Set(h?.days); return h ? grid(() => false, d => set.has(d), day, 16) : []; }
  const it = find(id);
  return it?.repeat ? grid(d => occursOn(it.repeat, it.date, d), d => !!it.hits?.[d], day, 16) : [];
}

// ---------- adding ----------
function sorted(text, fixes = []) {
  const v = String(text || '').trim().split(/\s*\n\s*/).join(', ');
  if (!v) return [];
  return sortInput(v, now()).map((p, i) => {
    const o = { ...p, ...fixes[i] };
    if (o.type === 'review') o.type = 'side';
    // the preview's menus hand back text; a lead time is saved as a number
    if (typeof o.alert === 'string') o.alert = o.alert === '' ? null : o.alert === 'none' ? 'none' : +o.alert;
    if (fixes[i] && 'date' in fixes[i] && !fixes[i].date) o.repeat = null;
    if (o.repeat && !o.date) o.date = tday();
    return o;
  });
}
export const preview = (text, fixes) => sorted(text, fixes).map((p, i) => ({
  index: i, title: p.title, type: p.type, region: p.region || null, date: p.date || null, time: p.time || null,
  alert: alertText(p.alert),
  note: [p.repeat && describe(p.repeat, p.date), p.place && `At ${p.place}`].filter(Boolean).join(', '),
}));
function newItem(d) {
  const it = { id: uid(), title: d.title, type: d.type, region: d.region, date: d.date, time: d.time, notes: d.notes || '', done: false, created: Date.now() };
  for (const k of ['place', 'geo', 'alert', 'links']) if (d[k] != null) it[k] = d[k];
  if (d.repeat) { it.repeat = d.repeat; it.hits = {}; }
  if (d.again) it.again = d.again;
  return it;
}
function addQuests(added) {
  if (!added.length) return nothing();
  state.items.push(...added);
  pickBonus(state, tday());
  const it = added[0], d = it.repeat && occursOn(it.repeat, it.date, tday()) ? tday() : it.date;
  const where = !d ? ' with no date' : ` ${d === tday() ? 'today' : 'on ' + fmtDay(d)}${it.time ? ` at ${fmtTime(it.time)}` : ''}`;
  return commit(added.length === 1 ? `${it.title} added${where}` : `${added.length} quests added`, { feel: 'done', show: d && d > tday() ? d : 'today' });
}
export const addText = (text, fixes) => addQuests(sorted(text, fixes).map(newItem));

// ---------- the quest form ----------
const alertText = a => a == null ? '' : String(a);
export function draft(id) {
  const it = find(id);
  return it && { title: it.title, type: it.type, region: it.region || null, date: it.date || null, time: it.time || null, notes: it.notes || '', place: it.place || '', links: linksText(it.links), alert: alertText(it.alert), repeat: it.repeat ? { freq: it.repeat.freq, every: it.repeat.every || 1, days: it.repeat.days || [], end: it.repeat.end || null } : null, again: againRule(it.again) };
}
export const blankDraft = (date, time) => ({ title: '', type: 'main', region: state.settings.regions[0].id, date: date || null, time: time || null, notes: '', place: '', links: '', alert: '', repeat: null, again: null });
export function draftFrom(text, fixes) {
  const p = sorted(text, fixes)[0];
  return p ? { ...blankDraft(p.date, p.time), title: p.title, type: p.type, region: p.region || null, place: p.place || '', repeat: p.repeat ? { days: [], end: null, ...p.repeat } : null } : null;
}
// What the title says about the day, time and the rest.
export function suggest(title) {
  const p = parseChunk(title || '', now());
  return { type: p.type === 'review' ? null : p.type, region: p.region || null, date: p.date || null, time: p.time || null, place: p.place || null, repeat: p.repeat ? { days: [], end: null, ...p.repeat } : null };
}
function readDraft(d, titleWas, it) {
  const date = d.date || null, time = d.time || null, again = againRule(d.again), repeat = d.repeat && !again ? cleanRule(d.repeat, date || tday()) : null;
  let title = d.title.trim();
  const p = parseChunk(title, now());
  if (title !== titleWas && (p.date || p.time) && (p.date || null) === date && (!p.time || p.time === time)) title = p.title || title;
  const hit = parseMapsLink(d.place, it?.place || ''), place = (hit ? hit.name : d.place.trim()) || null, links = parseLinks(d.links);
  return { title, type: d.type, region: d.region || null, date: (repeat || again) && !date ? tday() : date, time, notes: d.notes.trim(), repeat, again,
    place, geo: hit ? hit.geo : place ? it?.geo || null : null, links: links.length ? links : null,
    alert: d.alert === '' ? null : d.alert === 'none' ? 'none' : +d.alert };
}
export function addDraft(d) {
  if (!d.title.trim()) return nothing();
  return addQuests([newItem(readDraft(d, ''))]);
}
// Save only the fields that changed in the form, on top of the quest as it is
// now: a sync may have changed or removed it while the form was open.
export function saveDraft(id, d, was) {
  const it = find(id);
  if (!it) return nothing('That quest was deleted on another device');
  if (!d.title.trim()) return nothing();
  const full = readDraft(d, was.title, it), patch = {};
  for (const [field, key] of [['title', 'title'], ['type', 'type'], ['region', 'region'], ['date', 'date'], ['time', 'time'], ['notes', 'notes'], ['alert', 'alert'], ['links', 'links'], ['repeat', 'repeat'], ['again', 'again']]) {
    if (canon(d[field]) !== canon(was[field])) patch[key] = full[key];
  }
  if (d.place !== was.place) { patch.place = full.place; patch.geo = full.geo; }
  if ((patch.repeat || patch.again) && !it.date && !patch.date) patch.date = full.date;
  if (!Object.keys(patch).length) return nothing();
  if ('date' in patch) reschedule(it, patch.date, undefined, tday());
  if (patch.repeat) { it.hits ||= {}; it.done = false; it.doneDay = null; delete it.spawned; }
  Object.assign(it, patch);
  for (const k of ['repeat', 'again', 'place', 'geo', 'alert', 'links']) if (it[k] == null) delete it[k];
  pickBonus(state, tday());
  return commit('Quest saved');
}

// ---------- actions ----------
const rewardText = r => 'Finished. ' + ([r.xp && `${r.xp} XP`, r.scrip && `${r.scrip} scrip`, r.happy && `${r.happy} happiness`].filter(Boolean).join(', ') || 'No points') + ' earned';
export function finish(id, occ) {
  const it = find(id);
  if (!it || it.type === 'review') return nothing();
  if (occ && occ > tday()) return nothing('That day hasn’t come yet');
  const r = complete(state, id, now(), occ || null);
  return commit(r ? rewardText(r) : 'Marked not finished', { feel: r ? 'done' : 'undo' });
}
// From a notification, which may be old: never un-finishes a quest.
export function finishFromAlert(id, day) {
  const it = find(id);
  if (!it) return nothing();
  if (it.repeat ? it.hits?.[day] : it.done) return nothing();
  return finish(id, it.repeat ? day : null);
}
export function move(id, date, time) {
  const it = find(id);
  if (!it || it.repeat) return nothing();
  reschedule(it, date || null, time === undefined ? undefined : time || null, tday());
  pickBonus(state, tday());
  return commit(date ? `Moved to ${date === tday() ? 'today' : fmtDay(date)}${it.time ? ` at ${fmtTime(it.time)}` : ''}` : 'Date removed');
}
export function moveToTomorrow(id) {
  const it = find(id);
  return it && !it.done ? move(id, addDays(tday(), 1)) : nothing();
}
const hm = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
export function menuFor(id, occ) {
  const it = find(id);
  if (!it) return null;
  const day = tday(), mins = nowMins(day), moves = [];
  if (!it.repeat) {
    const later = Math.min(Math.ceil((mins + 60) / 15) * 15, 23 * 60 + 45), base = addDays(it.date > day ? it.date : day, 7);
    let sat = addDays(day, 1); while (fromKey(sat).getDay() !== 6) sat = addDays(sat, 1);
    const put = (label, date, time) => moves.push({ label, date, time: time ?? null, setsTime: time !== undefined });
    if (mins < 23 * 60) put(`Move to ${fmtTime(hm(later))} today`, day, hm(later));
    if (it.date !== addDays(day, 1)) put('Move to tomorrow', addDays(day, 1));
    if (it.date !== sat && sat !== addDays(day, 1)) put('Move to Saturday', sat);
    put(`Move to ${fmtDay(base)}`, base);
    if (it.date) put('Remove date', null, '');
  }
  const on = occ || day, other = it.type === 'main' ? 'side' : 'main';
  return {
    canFinish: it.type !== 'review' && !(it.repeat && (on > day || !occursOn(it.repeat, it.date, on))),
    done: it.repeat ? !!it.hits?.[on] : !!it.done, moves, otherType: other, otherName: TYPES[other].toLowerCase(),
  };
}
export function changeType(id, type) {
  const it = find(id);
  if (!it) return nothing();
  it.type = type; pickBonus(state, tday());
  return commit(`Changed to ${TYPES[type].toLowerCase()}`);
}
export function duplicate(id) {
  const it = find(id);
  if (!it) return nothing();
  const c = Object.assign(clone(it), { id: uid(), created: Date.now(), done: false, doneDay: null, doneAt: null, reward: null, penalized: null, title: `${it.title} (copy)` });
  delete c.updated; delete c.spawned;
  if (c.repeat) c.hits = {};
  state.items.push(c);
  return commit('Duplicated');
}
export function remove(id) {
  const it = find(id);
  if (!it) return nothing();
  state.items = state.items.filter(i => i !== it);
  return commit(`Deleted ${it.title}`);
}

export function tickHabit(id, day) {
  const h = state.habits.find(x => x.id === id), on = day || tday();
  if (!h || on > tday()) return nothing();
  const had = h.days.includes(on);
  habitCheck(state, id, now(), on);
  return commit(had ? 'Marked not finished' : rewardText(RULES.reward.habit), { feel: had ? 'undo' : 'done' });
}
export const habit = id => { const h = state.habits.find(x => x.id === id); return h ? { name: h.name, perk: h.perk || '' } : null; };
export function saveHabit(id, name, perk) {
  const h = id && state.habits.find(x => x.id === id);
  if (id && !h) return nothing('That habit was deleted on another device');
  if (h) Object.assign(h, { name: name.trim(), perk: perk.trim() });
  else state.habits.push({ id: uid(), name: name.trim(), perk: perk.trim(), days: [], earned: null });
  return commit(h ? 'Habit saved' : 'Habit added');
}
export function deleteHabit(id) { state.habits = state.habits.filter(x => x.id !== id); return commit('Habit deleted'); }
export function fortifyNow() { return fortify(state, now()) ? commit(`Threat is now ${state.stats.threat}`, { feel: 'done' }) : nothing(); }
export function acceptBonus() {
  if (!state.bonus || state.bonus.accepted) return nothing();
  state.bonus.accepted = true;
  return commit('Bonus quest added to today', { feel: 'done' });
}

// ---------- settings ----------
export function settingsView() {
  const s = state.settings;
  return {
    theme: s.theme, haptics: !!s.haptics, dayEnd: s.dayEnd,
    dayEnds: [0, 1, 2, 3, 4, 5, 6].map(h => ({ value: h, name: fmtHour(h) })),
    alertsOn: !!s.notify.on, alertLead: +(s.notify.lead ?? 10), leads: LEADS.map(([value, name]) => ({ value, name })),
    areas: s.regions.map(r => ({ id: r.id, name: areaName(r) })),
    types: Object.entries(TYPES).filter(([k]) => k !== 'review').map(([id, name]) => ({ id, name })),
    inboxKey: s.inboxKey || null, untouched: !state.settingsAt,
  };
}
export function setTheme(id) { state.settings.theme = id; return commit(null); }
export function setHaptics(on) { state.settings.haptics = !!on; return commit(null); }
export function setAlerts(on, lead) {
  state.settings.notify = { ...state.settings.notify, on: !!on, ...(lead == null ? {} : { lead: +lead }) };
  return commit(null, { undoable: false });
}
export function setDayEnd(h) {
  state.settings.dayEnd = +h;
  if (state.lastDay > tday()) state.lastDay = tday();
  return commit('Day end changed');
}
export function renameArea(id, name) {
  const r = state.settings.regions.find(x => x.id === id), v = String(name || '').trim();
  if (!r || !v || v === areaName(r)) return nothing();
  r.name = v;
  return commit('Area renamed');
}

// ---------- backup ----------
export const backup = () => ({ name: `outpost-backup-${dayKey(now())}.json`, json: JSON.stringify(state, null, 1) });
export function readBackup(json) {
  try { const s = migrate(JSON.parse(json)); return s ? { items: s.items.length } : null; } catch { return null; }
}
// `linked`: this device already syncs, so the backup replaces every device's
// copy. Before that, the backup is only this device's starting point, and the
// account's newer edits must still win at the first sign-in.
export function restore(json, linked) {
  const s = migrate(JSON.parse(json));
  if (!s) return nothing('That file isn’t an Outpost backup');
  // What was already kept or dismissed stays answered.
  const answered = state.suggestions.filter(x => x.answered), old = new Set(answered.map(x => x.id));
  s.suggestions = [...s.suggestions.filter(x => !old.has(x.id)), ...answered];
  const t = Date.now();
  if (linked) {
    s.resetAt = t; s.deleted = { ...state.deleted };
    for (const r of RECORDS.flatMap(k => s[k])) { r.updated = t; delete s.deleted[r.id]; }
    const ids = new Set(s.items.map(i => i.id));
    s.gcal = { ...state.gcal, map: Object.fromEntries(Object.entries(state.gcal?.map || {}).filter(([id]) => ids.has(id))) };
    state = s;
    rollover(state, now());
    return commit('Backup restored');
  }
  adopt(s);
  undoStack = [];
  seen = marks();
  return nothing('Backup restored');
}
// Copy a backup in beside what's already here. Importing it again changes
// nothing: records match by id, and points by their log entry.
export function addBackup(json) {
  const s = migrate(JSON.parse(json));
  if (!s) return nothing('That file isn’t an Outpost backup');
  const t = Date.now(), mine = clone(state);
  for (const side of [s, mine]) { delete side.resetAt; side.deleted = { ...side.deleted }; }
  for (const r of RECORDS.flatMap(k => s[k])) delete mine.deleted[r.id];
  // the side with more progress keeps its totals; the other adds what it earned
  const [base, other] = (s.stats.xp || 0) > (mine.stats.xp || 0) ? [s, mine] : [mine, s];
  base.savedAt = Math.max(s.savedAt || 0, mine.savedAt || 0) + 1;
  const out = migrate(clone(merge(other, base)));
  out.resetAt = t;   // so the copy already in iCloud can't undo it
  for (const r of RECORDS.flatMap(k => out[k])) r.updated = t;
  state = out;
  rollover(state, now());
  return commit('Backup added');
}
// Calendar changes come in like a sync, so they stay out of Undo.
export function calendarSync(input) {
  const was = essence(state);
  const writes = calendarPlan(state, { ...input, today: tday() }, d => newItem({ region: state.settings.regions[0].id, ...d }));
  const changed = essence(state) !== was;
  if (changed) { pickBonus(state, tday()); keep(); seen = marks(); }
  return { writes, changed };
}
// An event that couldn't be written is tried again next time.
export function calendarForget(ids) {
  for (const id of ids) delete state.acal?.map?.[id];
  keep();
  return true;
}
export function reset() {
  const { settings, deleted } = state;
  state = Object.assign(newState(), { settings, gcal: { map: {} }, deleted, resetAt: Date.now() });
  return commit('Everything deleted');
}

// ---------- alerts ----------
// Alerts from `from` to `to` (ms), soonest first. The text is what the
// notification shows; quests with no time have no alert. An alert whose lead
// has already begun (a quest added 5 minutes ahead, with a 10 minute lead) is
// included with its lateBody, so Swift can show it at the quest's own time.
export function alerts(from, to, max) {
  return alertsBetween(state, itemsOn, from - 1440 * 60000, to).filter(a => a.at > from).slice(0, max).map(a => ({
    key: a.key, id: a.it.id, day: a.day, fire: a.fire, at: a.at, title: a.it.title, body: alertBody(a, a.lead), lateBody: alertBody(a, 0), repeats: !!a.it.repeat,
  }));
}
function alertBody(a, lead) {
  const t = fmtTime(a.it.time), h = lead / 60;
  const when = lead === 0 ? 'Now' : lead >= 1440 ? `Tomorrow at ${t}` : `At ${t}, in ${lead < 60 ? `${lead} min` : `${h} hour${h === 1 ? '' : 's'}`}`;
  return a.it.place ? `${when}, ${a.it.place}` : when;
}
// Is a quest from an alert still to do? A snoozed alert may outlive it.
export function openQuest(id, day) { const it = find(id); return !!it && !(it.repeat ? it.hits?.[day] : it.done); }

// ---------- email summary ----------
export function inboxView(json, cleared) {
  const doc = JSON.parse(json), { items, bulkKeys } = visible(doc, cleared);
  const order = [...items.filter(i => i.kind === 'action'), ...items.filter(i => i.kind !== 'action')];
  return { mails: order.map(i => ({ key: i.key, from: i.from || '', subject: i.subject || '', summary: i.summary || '', url: i.url || '' })), bulkKeys };
}
