// Sync-ready data. Any backend (artifact db today, Firebase or similar next,
// the iPhone and Watch apps later) can store a state and merge two copies of
// it without losing edits made offline on another device.
//
// Rules:
// - items and habits merge record by record; the newer `updated` wins.
// - suggestions (the apps' Suggested list) merge the same way, but a copy that
//   was kept or dismissed beats one still waiting.
// - a deleted record is remembered in `deleted` {id: time}, so it can't come back.
// - log entries are append-only and merge by id. An undone entry is remembered
//   in `deleted` too.
// - stats follow the log: start from the copy saved last, add the entries only
//   the other copy has, take off the ones that were undone. So opening an old
//   copy on a second device can't roll the numbers back.
// - a "missed" entry is dropped when the other copy shows the quest was done in time.
// - happiness history keeps every day either copy knows.
// - settings come from the copy whose settings changed last (settingsAt), so a
//   device that merely re-saves can't undo a rename made elsewhere.
// - a reset or restored backup (resetAt) replaces the older log, stats and history.

import { addDays } from './dates.js';

const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const json = JSON.stringify;

// A record without the fields that change on their own: the edit time, and
// `penalized`, which every device works out for itself at the end of the day.
const content = ({ updated, penalized, ...r }) => json(r);

// The collections that merge record by record.
export const RECORDS = ['items', 'habits', 'lists', 'listItems', 'suggestions'];

// Compare with the last saved copy and stamp what changed.
export function stamp(prev, next, now = Date.now()) {
  next.deleted ||= {};
  for (const key of RECORDS) {
    next[key] ||= [];
    const before = new Map((prev?.[key] || []).map(r => [r.id, r]));
    const ids = new Set();
    for (const r of next[key]) {
      ids.add(r.id);
      const old = before.get(r.id);
      if (!old) { if (!r.updated || next.deleted[r.id] >= r.updated) r.updated = now; }
      else if (!r.updated || (r.updated === old.updated && content(old) !== content(r))) r.updated = now;
    }
    for (const id of before.keys()) if (!ids.has(id)) next.deleted[id] = now;
  }
  for (const l of next.log) if (!l.id) l.id = rid();
  // First save on a device: its settings are only the defaults, so they must not beat the synced ones.
  next.settingsAt = prev && json(prev.settings) !== json(next.settings) ? now : (prev?.settingsAt || next.settingsAt || 0);
  // Saving without a change doesn't make this copy the newest.
  const { savedAt: a, ...x } = prev || {}, { savedAt: b, ...y } = next;
  next.savedAt = prev && json(x) === json(y) ? prev.savedAt : now;
  return next;
}

function mergeRecords(a = [], b = [], deleted) {
  const out = new Map();
  for (const r of [...a, ...b]) {
    const cur = out.get(r.id);
    if (!cur) { out.set(r.id, r); continue; }
    // An undone keep or dismiss carries `reopened`, so the undo isn't undone.
    const settled = (x, y) => x.answered && !y.answered && !(y.reopened >= x.answered);
    const newer = settled(r, cur) || (!settled(cur, r) && (r.updated || 0) > (cur.updated || 0));
    const [win, lose] = newer ? [r, cur] : [cur, r];
    out.set(r.id, lose.penalized && !win.penalized && lose.date === win.date ? { ...win, penalized: lose.penalized } : win);
  }
  return [...out.values()].filter(r => !(deleted[r.id] >= (r.updated || 0)));
}

function mergeLog(older, newer, items, deleted) {
  const last = [older.lastDay, newer.lastDay].filter(Boolean).sort().pop();
  const cutoff = last ? addDays(last, -118) : '';     // older entries get tidied away; don't bring them back
  const mine = new Set(newer.log.map(l => l.id).filter(Boolean));
  const extra = older.log.filter(l => l.id ? !mine.has(l.id) && l.day >= cutoff : false);
  const byId = new Map(items.map(i => [i.id, i]));
  const all = [...extra, ...newer.log], gone = new Set(), wrong = new Set();
  for (const l of all) {
    if (deleted[l.id]) { gone.add(l); continue; }
    const it = l.kind === 'miss' && l.item && byId.get(l.item);
    if (it && (it.repeat ? it.hits?.[l.day] : it.done && it.doneDay <= l.day)) { gone.add(l); wrong.add(it.id); }
  }
  const missDays = new Set(all.filter(l => l.kind === 'miss' && !gone.has(l)).map(l => l.day));
  for (const l of all) if (l.kind === 'goodday' && l.id?.startsWith('good:') && missDays.has(l.day)) gone.add(l);
  for (const l of gone) if (l.id) deleted[l.id] ||= newer.savedAt || 1;

  const stats = { ...newer.stats };
  const add = (l, sign) => { for (const [k, f] of [['xp', 'xp'], ['scrip', 'scrip'], ['happiness', 'happy'], ['threat', 'threat']]) stats[k] = Math.max(0, Math.min(k === 'happiness' ? 100 : Infinity, (stats[k] || 0) + sign * (l[f] || 0))); };
  for (const l of extra) if (!gone.has(l)) add(l, 1);
  for (const l of newer.log) if (gone.has(l)) add(l, -1);
  if ((older.lastDay || '') > (newer.lastDay || '') && older.stats) stats.missStreak = older.stats.missStreak;
  if (last && all.some(l => l.kind === 'miss' && gone.has(l)) && !missDays.has(addDays(last, -1))) stats.missStreak = 0;
  const log = all.filter(l => !gone.has(l)).sort((x, y) => x.day.localeCompare(y.day));
  return { log, stats, wrong };
}

function mergeBonus(a, b) {   // b is from the newer copy
  if (!a || !b) return a || b || null;
  if (a.day !== b.day) return a.day > b.day ? a : b;
  return a.itemId === b.itemId ? { ...b, accepted: a.accepted || b.accepted } : a.accepted && !b.accepted ? a : b;
}

// Google Calendar links: keep every link either copy knows, or the events
// would be sent and fetched a second time.
function mergeGcal(a, b) {
  const [x, y] = (a?.last || 0) > (b?.last || 0) ? [b, a] : [a, b];
  return { ...a, ...b, map: { ...x?.map, ...y?.map }, ...(y?.last ? { last: y.last } : {}) };
}

const blank = s => !s.savedAt && !s.log?.length && RECORDS.every(k => !s[k]?.length);

// Merge two saved states into one. Neither input is changed.
export function merge(a, b) {
  if (!a || (b && blank(a))) return b || a;
  if (!b || blank(b)) return a;
  const [older, newer] = (a.savedAt || 0) <= (b.savedAt || 0) ? [a, b] : [b, a];
  const deleted = { ...older.deleted };
  for (const [id, t] of Object.entries(newer.deleted || {})) deleted[id] = Math.max(deleted[id] || 0, t);
  const out = { ...newer, deleted };
  if ((older.settingsAt || 0) > (newer.settingsAt || 0)) { out.settings = older.settings; out.settingsAt = older.settingsAt; }
  if (older.gcal || newer.gcal) out.gcal = mergeGcal(older.gcal, newer.gcal);
  if (older.acal || newer.acal) out.acal = mergeGcal(older.acal, newer.acal);   // Apple Calendar links (the apps)

  // Changes from the connector that either copy has carried out (the apps).
  if (older.applied || newer.applied) out.applied = { ...older.applied, ...newer.applied };

  const ra = older.resetAt || 0, rb = newer.resetAt || 0;
  if (ra !== rb) {
    // One copy was reset or restored since: only later edits from the other one count.
    const [keep, old, at] = ra > rb ? [older, newer, ra] : [newer, older, rb];
    const fresh = (l = []) => l.filter(r => r.answered || (r.updated || 0) > at);
    for (const k of RECORDS) out[k] = mergeRecords(keep[k], fresh(old[k]), deleted);
    for (const k of ['resetAt', 'log', 'stats', 'history', 'bonus', 'lastDay', 'gcal', 'acal']) if (k in keep) out[k] = keep[k]; else delete out[k];
    return out;
  }
  for (const k of RECORDS) out[k] = mergeRecords(older[k], newer[k], deleted);
  const { log, stats, wrong } = mergeLog(older, newer, out.items, deleted);
  if (wrong.size) out.items = out.items.map(i => wrong.has(i.id) && i.penalized ? { ...i, penalized: null } : i);
  out.log = log; out.stats = stats;
  out.history = { ...older.history, ...newer.history };
  if (older.bonus || newer.bonus) out.bonus = mergeBonus(older.bonus, newer.bonus);
  if ((older.lastDay || '') > (newer.lastDay || '')) out.lastDay = older.lastDay;
  return out;
}
