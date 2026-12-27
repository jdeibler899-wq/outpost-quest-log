// Game rules. Pure functions over the saved state, so they can be tested and
// reused unchanged by the iPhone and Watch apps later.

import { gameDay, addDays, weekStart } from './dates.js';
import { occursOn, track, describe } from './repeat.js';

export const RULES = {
  startHappiness: 70,
  reward: {
    main:     { xp: 40, scrip: 25, happy: 2, threat: -5 },
    side:     { xp: 15, scrip: 10, happy: 1, threat: 0 },
    bonus:    { xp: 25, scrip: 15, happy: 2, threat: -3 },
    reminder: { xp: 5,  scrip: 0,  happy: 0, threat: 0 },
    event:    { xp: 5,  scrip: 0,  happy: 0, threat: 0 },
    habit:    { xp: 10, scrip: 0,  happy: 1, threat: 0 },
  },
  lateRewardFactor: 0.5,   // finishing an overdue main quest pays half
  missBase: 5,             // first missed main quest costs 5 happiness
  missStep: 2,             // each further day in a row with a miss costs 2 more
  missMax: 15,
  threatPerMiss: 20,
  raidAt: 100,             // threat at or above this triggers a raid
  raidHappiness: 15,
  raidScripShare: 0.25,
  goodDayBonus: 1,         // a day with no misses and at least one main quest done
  fortifyCost: 50,         // spend scrip to cut threat
  fortifyAmount: 20,
  perkDays: 21,
  xpForLevel: lvl => 100 * lvl, // XP to go from lvl to lvl+1
};

export const TYPES = {
  main: 'Main quest', side: 'Side quest', event: 'Event', reminder: 'Reminder', review: 'Needs review',
};

export const DEFAULT_REGIONS = [
  { id: 'work', name: 'The Works', label: 'Work', color: '#2F5FD0' },
  { id: 'home', name: 'Homestead', label: 'Home', color: '#C2620A' },
  { id: 'health', name: 'Med Bay', label: 'Health', color: '#1B6B44' },
  { id: 'people', name: 'Commons', label: 'People', color: '#7A4FC2' },
  { id: 'self', name: 'Workshop', label: 'Personal', color: '#0F8C8C' },
];
// The name to show for an area: the one you chose, or a plain one while it still
// has its first name. The saved name stays, because Google events carry it.
export function areaName(r) {
  const d = DEFAULT_REGIONS.find(x => x.id === r.id);
  return d && r.name === d.name ? d.label : r.name;
}

export function newState(now = new Date()) {
  const day = gameDay(now, 4);
  return {
    v: 1,
    items: [],
    habits: [],
    lists: [],            // see lists.js
    listItems: [],
    suggestions: [], applied: {},      // things waiting to be kept or dismissed (the apps)
    stats: { happiness: RULES.startHappiness, threat: 0, scrip: 0, xp: 0, missStreak: 0 },
    history: {},          // gameDay -> happiness at day end
    log: [],              // {day, kind, xp, scrip, happy, threat, text}
    bonus: null,          // {day, itemId, accepted}
    lastDay: day,
    settings: {
      theme: 'field', haptics: true, sound: false,
      dayEnd: 4, regions: DEFAULT_REGIONS.map(r => ({ ...r })), name: '',
      notify: { on: false, lead: 10 },
    },
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const missCost = streak => Math.min(RULES.missBase + RULES.missStep * streak, RULES.missMax);

export function levelInfo(xp) {
  let lvl = 1, need = RULES.xpForLevel(1), rest = xp;
  while (rest >= need) { rest -= need; lvl++; need = RULES.xpForLevel(lvl); }
  return { level: lvl, into: rest, need, pct: Math.round((rest / need) * 100) };
}

// Change the stats and log it. The log holds what really changed (after the
// 0-100 limits), because syncing and undo rebuild the numbers from it. Returns
// that change. An entry with a fixed `id` is only ever applied once.
function apply(state, day, kind, delta, text, { id, item } = {}) {
  const s = state.stats, was = { ...s };
  if (id && (state.deleted?.[id] || state.log.some(l => l.id === id))) return null;
  s.xp = Math.max(0, s.xp + (delta.xp || 0));
  s.scrip = Math.max(0, s.scrip + (delta.scrip || 0));
  s.happiness = clamp(s.happiness + (delta.happy || 0), 0, 100);
  s.threat = clamp(s.threat + (delta.threat || 0), 0, 999);
  const real = { xp: s.xp - was.xp, scrip: s.scrip - was.scrip, happy: s.happiness - was.happiness, threat: s.threat - was.threat };
  state.log.push({ ...(id ? { id } : {}), day, kind, ...real, text, ...(item ? { item } : {}) });
  checkRaid(state, day);
  return real;
}

function checkRaid(state, day) {
  const s = state.stats;
  if (s.threat >= RULES.raidAt) {
    const lost = Math.floor(s.scrip * RULES.raidScripShare), happy = s.happiness, threat = s.threat;
    s.scrip -= lost;
    s.happiness = clamp(s.happiness - RULES.raidHappiness, 0, 100);
    s.threat = 0;
    state.log.push({ day, kind: 'raid', xp: 0, scrip: -lost, happy: s.happiness - happy, threat: -threat, text: `Raid! Lost ${lost} scrip and ${RULES.raidHappiness} happiness.` });
  }
}

export function today(state, now = new Date()) {
  return gameDay(now, state.settings.dayEnd);
}

// Anything you still have to do whose day has passed stays on Today until it's
// done or moved: main and side quests and reminders. Events just happened, so
// they drop off.
export function isOverdue(item, day) {
  return !item.repeat && !item.done && item.type !== 'event' && item.type !== 'review' && !!item.date && item.date < day;
}

// Move an item to a new day and/or time. A new date today or later is a fresh
// deadline: the miss is forgiven for scoring, so finishing it pays in full.
export function reschedule(item, date, time, day) {
  if (date !== undefined) {
    if (date !== item.date && (!date || date >= day)) item.penalized = null;
    item.date = date;
  }
  if (time !== undefined) item.time = time;
  return item;
}

// Does this item show up on `day`? One-off items on their date, recurring ones on each occurrence.
export const isOn = (it, day) => it.repeat ? occursOn(it.repeat, it.date, day) : it.date === day;

// One row per item on `day`. A recurring item becomes a copy that carries the
// occurrence day (occ) and whether that day was done.
export function instance(it, day) {
  if (!it.repeat) return it;
  const hit = it.hits?.[day];
  return { ...it, occ: day, done: !!hit, doneDay: hit ? day : null, reward: hit?.r || null };
}
export function itemsOn(state, day) {
  return state.items.filter(i => i.type !== 'review' && isOn(i, day)).map(i => instance(i, day));
}

// What's ahead after `day`, grouped by date: every dated quest that's still
// open, and the next time each repeating one comes round (within `span` days).
export function comingUp(state, day, span = 60) {
  const out = [];
  for (const it of state.items) {
    if (it.type === 'review' || !it.date) continue;
    if (!it.repeat) { if (!it.done && it.date > day) out.push({ day: it.date, it }); continue; }
    for (let k = addDays(day, 1), i = 0; i < span; k = addDays(k, 1), i++) {
      if (occursOn(it.repeat, it.date, k) && !it.hits?.[k]) { out.push({ day: k, it: instance(it, k) }); break; }
    }
  }
  out.sort((a, b) => a.day.localeCompare(b.day) || (!a.it.time - !b.it.time) || (a.it.time || '').localeCompare(b.it.time || ''));
  const days = [];
  for (const { day: d, it } of out) {
    if (days.at(-1)?.day !== d) days.push({ day: d, items: [] });
    days.at(-1).items.push(it);
  }
  return days;
}

// Mark an item done (or undo). Returns the reward applied.
export function complete(state, id, now = new Date(), occ = null, logId) {
  const it = state.items.find(i => i.id === id);
  if (!it) return null;
  const day = today(state, now);
  if (it.repeat) return completeOcc(state, it, occ || day, day, now, logId);
  if (it.done) {
    // undo: reverse the logged reward
    const r = it.reward || {};
    apply(state, day, 'undo', { xp: -(r.xp || 0), scrip: -(r.scrip || 0), happy: -(r.happy || 0), threat: -(r.threat || 0) }, `Undid ${it.title}`);
    it.done = false; it.doneDay = null; it.reward = null;
    return null;
  }
  const isBonus = state.bonus && state.bonus.itemId === id && state.bonus.accepted && state.bonus.day === day;
  let r = { ...(RULES.reward[isBonus ? 'bonus' : it.type] || RULES.reward.reminder) };
  if (it.penalized) { r.xp = Math.round(r.xp * RULES.lateRewardFactor); r.scrip = Math.round(r.scrip * RULES.lateRewardFactor); }
  it.done = true; it.doneDay = day; it.doneAt = now.getTime();
  it.reward = apply(state, day, isBonus ? 'bonus' : it.type, r, it.title, { id: logId });
  return r;
}

// Tick (or untick) one day of a recurring item. Later days can't be ticked yet;
// a past day pays half, like an overdue quest.
function completeOcc(state, it, occ, day, now, logId) {
  if (occ > day || !occursOn(it.repeat, it.date, occ)) return null;
  it.hits ||= {};
  const hit = it.hits[occ];
  if (hit) {
    const r = hit.r || {};
    apply(state, day, 'undo', { xp: -(r.xp || 0), scrip: -(r.scrip || 0), happy: -(r.happy || 0), threat: -(r.threat || 0) }, `Undid ${it.title}`);
    delete it.hits[occ];
    return null;
  }
  let r = { ...(RULES.reward[it.type] || RULES.reward.reminder) };
  if (occ < day) { r.xp = Math.round(r.xp * RULES.lateRewardFactor); r.scrip = Math.round(r.scrip * RULES.lateRewardFactor); r.happy = 0; r.threat = 0; }
  it.hits[occ] = { at: now.getTime(), r: apply(state, day, it.type, r, it.title, { id: logId }) };
  return r;
}

// Tick or untick a habit for today or an earlier day.
export function habitCheck(state, habitId, now = new Date(), on = null) {
  const h = state.habits.find(x => x.id === habitId);
  const day = today(state, now);
  on ||= day;
  if (!h || on > day) return;
  const i = h.days.indexOf(on);
  if (i >= 0) {
    h.days.splice(i, 1);
    apply(state, day, 'undo', { xp: -RULES.reward.habit.xp, happy: -RULES.reward.habit.happy }, `Undid ${h.name}`);
    if (h.days.length < RULES.perkDays) h.earned = null;
  } else {
    h.days.push(on);
    apply(state, day, 'habit', RULES.reward.habit, h.name);
    if (h.days.length >= RULES.perkDays && !h.earned) {
      h.earned = day;
      state.log.push({ day, kind: 'perk', xp: 0, scrip: 0, happy: 0, threat: 0, text: `Perk earned: ${h.perk}` });
    }
  }
}

export function fortify(state, now = new Date()) {
  const s = state.stats;
  if (s.scrip < RULES.fortifyCost || s.threat <= 0) return false;
  apply(state, today(state, now), 'fortify', { scrip: -RULES.fortifyCost, threat: -RULES.fortifyAmount }, 'Fortified defenses');
  return true;
}

// Close out every game day that has ended since lastDay.
export function rollover(state, now = new Date()) {
  const cur = today(state, now);
  const events = [];
  let guard = 0;
  while (state.lastDay < cur && guard++ < 400) {
    const day = state.lastDay;
    const missed = state.items.filter(i => i.type === 'main' && (i.repeat
      ? occursOn(i.repeat, i.date, day) && !i.hits?.[day]
      : !i.done && !i.penalized && i.date && i.date <= day));
    const doneMain = state.items.some(i => i.type === 'main' && (i.repeat ? !!i.hits?.[day] : i.doneDay === day));
    if (missed.length) {
      for (const it of missed) {
        const cost = missCost(state.stats.missStreak);
        if (!it.repeat) it.penalized = day;
        apply(state, day, 'miss', { happy: -cost, threat: RULES.threatPerMiss }, `Missed: ${it.title}`, { id: `miss:${day}:${it.id}`, item: it.id });
        events.push(`Missed "${it.title}" (-${cost} happiness)`);
      }
      state.stats.missStreak++;
    } else {
      state.stats.missStreak = 0;
      if (doneMain) apply(state, day, 'goodday', { happy: RULES.goodDayBonus }, 'Clean day', { id: `good:${day}` });
    }
    state.history[day] = state.stats.happiness;
    state.lastDay = addDays(day, 1);
  }
  if (state.lastDay > cur) state.lastDay = cur; // clock moved backwards
  pickBonus(state, cur);
  prune(state, cur);
  return events;
}

// Offer one undated side quest per day as the bonus quest.
export function pickBonus(state, day) {
  if (state.bonus && state.bonus.day === day) return;
  const pool = state.items.filter(i => i.type === 'side' && !i.done && !i.date && !i.repeat);
  if (!pool.length) { state.bonus = null; return; }
  // deterministic per day, so reloads don't reshuffle
  let h = 0; for (const c of day) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  state.bonus = { day, itemId: pool[h % pool.length].id, accepted: false };
}

function prune(state, day) {
  const cutoff = addDays(day, -120);
  state.log = state.log.filter(l => l.day >= cutoff);
  for (const k of Object.keys(state.history)) if (k < addDays(day, -400)) delete state.history[k];
  state.items = state.items.filter(i => !(i.done && i.doneDay && i.doneDay < cutoff && !(i.date >= cutoff)) && !(i.repeat?.end && i.repeat.end < cutoff));
  const keep = addDays(day, -800); // recurring records are kept for about two years
  for (const i of state.items) if (i.hits) for (const k of Object.keys(i.hits)) if (k < keep) delete i.hits[k];
}

// Weekly numbers for the report screen.
export function weekReport(state, now = new Date()) {
  const day = today(state, now);
  const start = weekStart(day);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const happy = days.map(d => d === day ? state.stats.happiness : (d < day ? state.history[d] ?? null : null));
  const inWeek = d => d && d >= start && d <= days[6];
  const shown = days.filter(d => d <= day).flatMap(d => state.items.filter(i => i.repeat && isOn(i, d)).map(i => instance(i, d)));
  const mains = [...state.items.filter(i => i.type === 'main' && !i.repeat && inWeek(i.date)), ...shown.filter(i => i.type === 'main')];
  const mainsDone = mains.filter(i => i.done).length;
  const logW = state.log.filter(l => inWeek(l.day));
  const xp = logW.reduce((a, l) => a + l.xp, 0);
  const scrip = logW.reduce((a, l) => a + l.scrip, 0);
  const misses = logW.filter(l => l.kind === 'miss');
  const raids = logW.filter(l => l.kind === 'raid').length;
  const regions = state.settings.regions.map(r => {
    const its = [...state.items.filter(i => !i.repeat && i.region === r.id && ['main', 'side', 'reminder'].includes(i.type) && (inWeek(i.date) || inWeek(i.doneDay))),
      ...shown.filter(i => i.region === r.id && ['main', 'side', 'reminder'].includes(i.type) && (i.done || i.occ < day))];
    const done = its.filter(i => i.done).length;
    return { ...r, total: its.length, done, pct: its.length ? Math.round(100 * done / its.length) : null };
  });
  const prevStart = addDays(start, -7);
  const before = state.history[addDays(start, -1)] ?? null;
  return { start, days, day, happy, mains: mains.length, mainsDone, xp, scrip, misses, raids, regions, before, prevStart };
}

// Plain-text week summary to paste into a Claude chat.
export function weekSummaryText(state, now = new Date()) {
  const r = weekReport(state, now);
  const reg = r.regions.filter(x => x.total).map(x => `${areaName(x)}: ${x.done}/${x.total} done`).join('; ') || 'no tracked items';
  const missList = r.misses.map(m => m.text.replace(/^Missed: /, '')).join(', ') || 'none';
  const upcoming = state.items
    .filter(i => !i.repeat && !i.done && i.date && i.date > r.days[6] && i.date <= addDays(r.days[6], 7))
    .map(i => `${i.date} ${i.time || ''} ${i.title} [${TYPES[i.type]}]`.replace(/\s+/g, ' ')).join('\n') || 'nothing scheduled yet';
  const routines = state.items.filter(i => i.repeat && i.date <= r.day)
    .map(i => { const t = track(i, r.day, 7); return `${i.title} (${describe(i.repeat, i.date).toLowerCase()}): ${t.done}/${t.due} this week, streak ${t.streak}`; }).join('; ') || 'none';
  const hp = r.happy.map((v, i) => `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]} ${v ?? '-'}`).join(', ');
  return `My week (from my quest app), week of ${r.start}:
- Happiness by day: ${hp}
- Main quests done: ${r.mainsDone}/${r.mains}
- Missed: ${missList}
- XP earned: ${r.xp}; threat now ${state.stats.threat}/100; raids: ${r.raids}
- By area: ${reg}
- Repeating tasks: ${routines}
Next week so far:
${upcoming}`;
}
