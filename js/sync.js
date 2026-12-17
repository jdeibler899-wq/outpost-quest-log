// Sync-ready data. Any backend (artifact db today, Firebase or similar next,
// the iPhone and Watch apps later) can store a state and merge two copies of
// it without losing edits made offline on another device.
//
// Rules:
// - items and habits merge record by record; the newer `updated` wins.
// - a deleted record is remembered in `deleted` {id: time}, so it can't come back.
// - log entries are append-only and merge by id.
// - happiness history keeps every day either copy knows.
// - settings come from the copy whose settings changed last (settingsAt), so a
//   device that merely re-saves can't undo a rename made elsewhere.
// - stats and the day counter come from the copy saved last.

const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Compare with the last saved copy and stamp what changed.
export function stamp(prev, next, now = Date.now()) {
  next.deleted ||= {};
  for (const key of ['items', 'habits']) {
    const before = new Map((prev?.[key] || []).map(r => [r.id, r]));
    const ids = new Set();
    for (const r of next[key]) {
      ids.add(r.id);
      const old = before.get(r.id);
      if (!old || !r.updated) { r.updated ||= now; continue; }
      const { updated: a, ...x } = old, { updated: b, ...y } = r;
      if (JSON.stringify(x) !== JSON.stringify(y)) r.updated = now;
    }
    for (const id of before.keys()) if (!ids.has(id)) next.deleted[id] = now;
  }
  for (const l of next.log) if (!l.id) l.id = rid();
  const changed = !prev || JSON.stringify(prev.settings) !== JSON.stringify(next.settings);
  next.settingsAt = changed ? now : (prev.settingsAt || next.settingsAt || 0);
  next.savedAt = now;
  return next;
}

function mergeRecords(a = [], b = [], deleted) {
  const out = new Map();
  for (const r of [...a, ...b]) {
    const cur = out.get(r.id);
    if (!cur || (r.updated || 0) > (cur.updated || 0)) out.set(r.id, r);
  }
  return [...out.values()].filter(r => !(deleted[r.id] >= (r.updated || 0)));
}

// Merge two saved states into one. Neither input is changed.
export function merge(a, b) {
  if (!a) return b;
  if (!b) return a;
  const [older, newer] = (a.savedAt || 0) <= (b.savedAt || 0) ? [a, b] : [b, a];
  const deleted = { ...older.deleted };
  for (const [id, t] of Object.entries(newer.deleted || {})) deleted[id] = Math.max(deleted[id] || 0, t);
  const logIds = new Set();
  const log = [];
  for (const l of [...older.log, ...newer.log]) {
    if (l.id && logIds.has(l.id)) continue;
    if (l.id) logIds.add(l.id);
    log.push(l);
  }
  log.sort((x, y) => x.day.localeCompare(y.day));
  return {
    ...newer,
    items: mergeRecords(older.items, newer.items, deleted),
    habits: mergeRecords(older.habits, newer.habits, deleted),
    history: { ...older.history, ...newer.history },
    log,
    deleted,
    ...((older.settingsAt || 0) > (newer.settingsAt || 0) ? { settings: older.settings, settingsAt: older.settingsAt } : {}),
    savedAt: newer.savedAt,
  };
}
