// Undo one step. Only what that step changed is put back, on top of whatever
// the state holds now, so tasks that arrived from another device in the
// meantime stay. `before` and `after` are the states around the step.

import { RECORDS } from './sync.js';

const byId = l => new Map((l || []).map(r => [r.id, r]));
const same = (x, y) => {
  if (!x || !y) return x === y;
  const { updated: a, ...p } = x, { updated: b, ...q } = y;
  return JSON.stringify(p) === JSON.stringify(q);
};
const clamp = (v, hi = Infinity) => Math.max(0, Math.min(hi, v));

export function undoStep(state, before, after, t = Date.now()) {
  // A reset or a restored backup replaced everything, so everything goes back.
  if ((before.resetAt || 0) !== (after.resetAt || 0)) {
    const back = { ...before, resetAt: t, gcal: state.gcal, deleted: { ...state.deleted } };
    for (const r of RECORDS.flatMap(k => back[k] || [])) { r.updated = t; delete back.deleted[r.id]; }
    return back;
  }
  state.deleted ||= {};
  for (const key of RECORDS) {
    state[key] ||= [];
    const was = byId(before[key]), is = byId(after[key]);
    for (const id of new Set([...was.keys(), ...is.keys()])) {
      const old = was.get(id);
      if (same(old, is.get(id))) continue;
      const i = state[key].findIndex(r => r.id === id);
      if (!old) { if (i >= 0) state[key].splice(i, 1); continue; }   // the step added it
      const back = { ...old, updated: t };                            // the step changed or deleted it
      if (is.get(id)?.answered && !old.answered) back.reopened = t;
      delete state.deleted[id];
      if (i >= 0) state[key][i] = back; else state[key].push(back);
    }
  }
  // Take back the points the step gave or cost.
  const had = new Set(before.log.map(l => l.id)), s = state.stats;
  for (const l of after.log) {
    if (!l.id || had.has(l.id) || !state.log.some(x => x.id === l.id)) continue;
    s.xp = clamp(s.xp - l.xp); s.scrip = clamp(s.scrip - l.scrip);
    s.happiness = clamp(s.happiness - l.happy, 100); s.threat = clamp(s.threat - l.threat);
    state.log = state.log.filter(x => x.id !== l.id);
    state.deleted[l.id] = t;
  }
  for (const k of new Set([...Object.keys(before.settings), ...Object.keys(after.settings)])) {
    if (JSON.stringify(before.settings[k]) === JSON.stringify(after.settings[k])) continue;
    if (k in before.settings) state.settings[k] = before.settings[k]; else delete state.settings[k];
  }
  if (JSON.stringify(before.bonus) !== JSON.stringify(after.bonus)) state.bonus = before.bonus;
  return state;
}
