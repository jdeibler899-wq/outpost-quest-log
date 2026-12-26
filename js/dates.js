// Local-date helpers. Every date in the app is a local "YYYY-MM-DD" string,
// never toISOString (that is UTC and shifts the day near midnight).

export const pad = n => String(n).padStart(2, '0');

export function dayKey(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key, n) {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return dayKey(d);
}

// The "game day" ends at dayEndHour (default 4 AM), so 1:30 AM still counts
// as the day before.
export function gameDay(now, dayEndHour = 4) {
  const d = new Date(now.getTime() - dayEndHour * 3600 * 1000);
  return dayKey(d);
}

// Monday of the week holding key.
export function weekStart(key) {
  const d = fromKey(key);
  const dow = (d.getDay() + 6) % 7; // Mon = 0
  d.setDate(d.getDate() - dow);
  return dayKey(d);
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function fmtDay(key) {
  const d = fromKey(key);
  return `${DOW[d.getDay()]}, ${MON[d.getMonth()]} ${d.getDate()}`;
}
export const dowName = key => DOW[fromKey(key).getDay()];

export function fmtTime(t) {
  if (!t) return '';
  let [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${pad(m)} ${ap}`;
}

export function fmtHour(h) {
  if (h === 0) return '12:00 AM';
  return fmtTime(`${pad(h)}:00`);
}
