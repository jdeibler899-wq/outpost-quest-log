// Repeat rules for recurring quests, and the long-term record of each one.
// Pure functions on "YYYY-MM-DD" day keys, shared with the future iPhone and
// Watch apps.
//
// A rule looks like { freq: 'day'|'week'|'month'|'year', every: 1, days: [1,3], end: null }
//   days  — weekdays for weekly rules, 0 = Sunday … 6 = Saturday
//   end   — last day it can occur, or null for forever
// A recurring item keeps its first day in `date` and its record in
// `hits`: { 'YYYY-MM-DD': { at: timestamp, r: reward } } for each day it was done.

import { fromKey, addDays, weekStart } from './dates.js';

export const FREQS = ['day', 'week', 'month', 'year'];
const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const UNIT = { day: 'day', week: 'week', month: 'month', year: 'year' };

const daysBetween = (a, b) => Math.round((fromKey(b) - fromKey(a)) / 86400000);
const lastDom = (y, m) => new Date(y, m + 1, 0).getDate();

export function cleanRule(rule, startDay) {
  if (!rule || !FREQS.includes(rule.freq)) return null;
  const every = Math.max(1, Math.min(99, Math.round(Number(rule.every) || 1)));
  let days = rule.freq === 'week' ? [...new Set((rule.days || []).map(Number).filter(d => d >= 0 && d <= 6))].sort() : [];
  if (rule.freq === 'week' && !days.length && startDay) days = [fromKey(startDay).getDay()];
  const end = /^\d{4}-\d{2}-\d{2}$/.test(rule.end || '') ? rule.end : null;
  return { freq: rule.freq, every, ...(rule.freq === 'week' ? { days } : {}), end };
}

// Does an item with this rule, starting on `start`, occur on `day`?
export function occursOn(rule, start, day) {
  if (!rule || !start || day < start) return false;
  if (rule.end && day > rule.end) return false;
  const n = rule.every || 1;
  const d = fromKey(day), s = fromKey(start);
  switch (rule.freq) {
    case 'day':
      return daysBetween(start, day) % n === 0;
    case 'week': {
      const days = rule.days?.length ? rule.days : [s.getDay()];
      if (!days.includes(d.getDay())) return false;
      return (daysBetween(weekStart(start), weekStart(day)) / 7) % n === 0;
    }
    case 'month': {
      const months = (d.getFullYear() - s.getFullYear()) * 12 + d.getMonth() - s.getMonth();
      if (months % n) return false;
      return d.getDate() === Math.min(s.getDate(), lastDom(d.getFullYear(), d.getMonth()));
    }
    case 'year': {
      if ((d.getFullYear() - s.getFullYear()) % n || d.getMonth() !== s.getMonth()) return false;
      return d.getDate() === Math.min(s.getDate(), lastDom(d.getFullYear(), d.getMonth()));
    }
  }
  return false;
}

// First day on or after `from` when the rule occurs (within ~2 years), or null.
export function nextOn(rule, start, from) {
  let d = from < start ? start : from;
  for (let i = 0; i < 800; i++, d = addDays(d, 1)) {
    if (rule.end && d > rule.end) return null;
    if (occursOn(rule, start, d)) return d;
  }
  return null;
}

export function occurrences(rule, start, from, to) {
  const out = [];
  for (let d = from < start ? start : from; d <= to; d = addDays(d, 1)) if (occursOn(rule, start, d)) out.push(d);
  return out;
}

const ordinal = n => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "Every day", "Weekdays", "Every other week on Mon, Thu", "Every 3 days", "Monthly on the 15th"
export function describe(rule, start) {
  if (!rule) return 'Never';
  const n = rule.every || 1;
  const s = start ? fromKey(start) : new Date();
  const every = n === 1 ? 'Every' : n === 2 ? 'Every other' : `Every ${n}`;
  const unit = n > 2 ? UNIT[rule.freq] + 's' : UNIT[rule.freq];
  let txt;
  if (rule.freq === 'week') {
    const days = rule.days?.length ? rule.days : [s.getDay()];
    const key = days.join('');
    if (n === 1 && key === '12345') txt = 'Weekdays';
    else if (n === 1 && key === '06') txt = 'Weekends';
    else if (n === 1 && days.length === 7) txt = 'Every day';
    else txt = `${every} ${unit} on ${days.map(d => DOW_SHORT[d]).join(', ')}`;
  } else if (rule.freq === 'day') {
    txt = n === 1 ? 'Every day' : `${every} ${unit}`;
  } else if (rule.freq === 'month') {
    txt = `${n === 1 ? 'Monthly' : `${every} ${unit}`} on the ${ordinal(s.getDate())}`;
  } else {
    txt = `${n === 1 ? 'Yearly' : `${every} ${unit}`} on ${MONTHS[s.getMonth()]} ${s.getDate()}`;
  }
  if (rule.end) { const e = fromKey(rule.end); txt += `, until ${MONTHS[e.getMonth()]} ${e.getDate()}`; }
  return txt;
}

// Long-term record for one recurring item up to `today`.
//   done/due — over the last `window` days; streak counts back over scheduled
//   days (today only counts once it is done); best is the longest run ever kept.
export function track(item, today, window = 30) {
  const rule = item.repeat, start = item.date, hits = item.hits || {};
  const from = addDays(today, -(window - 1));
  const due = occurrences(rule, start, from, today).filter(d => d < today || hits[d]);
  const done = due.filter(d => hits[d]).length;
  let streak = 0;
  for (let d = today, i = 0; i < 800 && d >= start; d = addDays(d, -1), i++) {
    if (!occursOn(rule, start, d)) continue;
    if (hits[d]) streak++;
    else if (d === today) continue;
    else break;
  }
  let best = 0, run = 0;
  const first = Object.keys(hits).sort()[0] || today;
  for (const d of occurrences(rule, start, first < start ? start : first, today)) {
    if (hits[d]) { run++; best = Math.max(best, run); } else if (d !== today) run = 0;
  }
  const total = Object.keys(hits).length;
  return { done, due: due.length, pct: due.length ? Math.round(100 * done / due.length) : null, streak, best, total };
}

// Grid cells for the last `weeks` weeks (Mon–Sun columns), oldest first:
// 'done' | 'miss' | 'off' (not scheduled) | 'today' (scheduled, still open) | 'future'
export function grid(isDue, isDone, today, weeks = 16) {
  const first = addDays(weekStart(today), -7 * (weeks - 1));
  const cells = [];
  for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(first, i);
    let s;
    if (d > today) s = 'future';
    else if (isDone(d)) s = 'done';
    else if (!isDue(d)) s = 'off';
    else s = d === today ? 'today' : 'miss';
    cells.push({ d, s });
  }
  return cells;
}

// iCalendar RRULE text for the .ics export.
export function toRRule(rule) {
  const f = { day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' }[rule.freq];
  const parts = [`FREQ=${f}`];
  if (rule.every > 1) parts.push(`INTERVAL=${rule.every}`);
  if (rule.freq === 'week' && rule.days?.length) parts.push('BYDAY=' + rule.days.map(d => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][d]).join(','));
  if (rule.end) parts.push(`UNTIL=${rule.end.replace(/-/g, '')}T235959`);
  return parts.join(';');
}
