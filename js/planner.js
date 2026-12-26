// Calendar layout: which days a view shows, and where each block sits in the
// hour grid. Pure functions, so they can be tested and reused.

import { addDays, dayKey, fromKey, weekStart, fmtDay, MONTHS_LONG } from './dates.js';

export const VIEWS = [['day', 'Day'], ['3day', '3 days'], ['week', 'Week'], ['month', 'Month']];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SPAN = { day: 1, '3day': 3, week: 7 };
const DAY_MIN = 24 * 60;

export const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
export const longDay = k => { const d = fromKey(k); return `${DAYS_LONG[d.getDay()]}, ${MONTHS_LONG[d.getMonth()]} ${d.getDate()}`; };

export function viewDays(view, day) {
  if (view === 'month') {
    const d = fromKey(day), last = dayKey(new Date(d.getFullYear(), d.getMonth() + 1, 0)), out = [];
    for (let k = weekStart(dayKey(new Date(d.getFullYear(), d.getMonth(), 1))); k <= last || out.length % 7; k = addDays(k, 1)) out.push(k);
    return out;
  }
  const from = view === 'week' ? weekStart(day) : day;
  return Array.from({ length: SPAN[view] }, (_, i) => addDays(from, i));
}

export function step(view, day, dir) {
  if (view !== 'month') return addDays(day, SPAN[view] * dir);
  const d = fromKey(day);
  return dayKey(new Date(d.getFullYear(), d.getMonth() + dir, 1));
}

export function viewTitle(view, day) {
  if (view === 'day') return longDay(day);
  const d = fromKey(day);
  if (view === 'month') return `${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
  const days = viewDays(view, day), a = fromKey(days[0]), b = fromKey(days.at(-1));
  const short = x => fmtDay(dayKey(x)).split(', ')[1]; // "Dec 26"
  return `${short(a)} to ${a.getMonth() === b.getMonth() ? b.getDate() : short(b)}`;
}

// How long an item takes on the grid: its own length, or a usual one.
export const lengthOf = it => it.dur || (it.type === 'event' ? 60 : 30);

// First and last hour to draw: 7 AM to 9 PM, stretched to fit what's there.
export function hourRange(items, extra = []) {
  let from = 7, to = 21;
  for (const it of items) {
    const s = toMin(it.time);
    from = Math.min(from, Math.floor(s / 60));
    to = Math.max(to, Math.ceil(Math.min(s + lengthOf(it), DAY_MIN) / 60));
  }
  for (const m of extra) { from = Math.min(from, Math.floor(m / 60)); to = Math.max(to, Math.min(24, Math.floor(m / 60) + 1)); }
  return [from, to];
}

// Put one day's timed items side by side where they overlap. Each result has
// start and end in minutes, its lane, and how many lanes its group needs.
export function lanes(items, minLen = 30) {
  const list = items.map(it => {
    const start = toMin(it.time);
    return { it, start, end: Math.min(DAY_MIN, start + Math.max(minLen, lengthOf(it))) };
  }).sort((a, b) => a.start - b.start || b.end - a.end);
  let group = [], ends = [], groupEnd = -1;
  const close = () => { for (const b of group) b.lanes = ends.length; group = []; ends = []; };
  for (const b of list) {
    if (b.start >= groupEnd) { close(); groupEnd = -1; }
    const free = ends.findIndex(e => e <= b.start);
    b.lane = free < 0 ? ends.length : free;
    ends[b.lane] = b.end;
    groupEnd = Math.max(groupEnd, b.end);
    group.push(b);
  }
  close();
  return list;
}
