// Calendar feed: export dated items as .ics (Google and Apple Calendar both
// import it) and import events from an .ics file exported by either.

import { pad, dayKey } from './dates.js';
import { toRRule } from './repeat.js';

const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
const compact = d => d.replace(/-/g, '');

export function toICS(items, regions) {
  const stamp = new Date();
  const dtstamp = `${stamp.getUTCFullYear()}${pad(stamp.getUTCMonth() + 1)}${pad(stamp.getUTCDate())}T${pad(stamp.getUTCHours())}${pad(stamp.getUTCMinutes())}00Z`;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Outpost//Quest Log//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Outpost quests'];
  for (const it of items) {
    if (!it.date || it.type === 'review') continue;
    const reg = regions.find(r => r.id === it.region);
    lines.push('BEGIN:VEVENT', `UID:${it.uid || it.id}@outpost`, `DTSTAMP:${dtstamp}`);
    if (it.time) {
      const start = `${compact(it.date)}T${it.time.replace(':', '')}00`;
      const [h, m] = it.time.split(':').map(Number);
      const end = new Date(2000, 0, 1, h, m + (it.type === 'event' ? 60 : 15));
      const endDay = end.getDate() > 1 ? nextDay(it.date) : it.date;
      lines.push(`DTSTART:${start}`, `DTEND:${compact(endDay)}T${pad(end.getHours())}${pad(end.getMinutes())}00`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compact(it.date)}`, `DTEND;VALUE=DATE:${compact(nextDay(it.date))}`);
    }
    if (it.repeat) lines.push(`RRULE:${toRRule(it.repeat)}`);
    const label = it.type === 'main' ? 'Main quest: ' : it.type === 'side' ? 'Side quest: ' : '';
    lines.push(`SUMMARY:${esc(label + it.title)}${it.done && !it.repeat ? ' ✓' : ''}`);
    if (it.place) lines.push(`LOCATION:${esc(it.place)}`);
    lines.push(`DESCRIPTION:${esc([reg ? reg.name : '', it.notes || ''].filter(Boolean).join('\n'))}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n');
}

function nextDay(key) {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + 1));
}

function fold(line) {
  if (line.length <= 74) return line;
  const out = [];
  for (let i = 0; i < line.length; i += 73) out.push((i ? ' ' : '') + line.slice(i, i + 73));
  return out.join('\r\n');
}

const unesc = s => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

// Returns [{uid, title, date, time, notes}]
export function fromICS(text) {
  const raw = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null;
  for (const line of raw) {
    if (line === 'BEGIN:VEVENT') { ev = {}; continue; }
    if (line === 'END:VEVENT') { if (ev && ev.title && ev.date) out.push(ev); ev = null; continue; }
    if (!ev) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(';');
    const val = line.slice(i + 1);
    if (name === 'SUMMARY') ev.title = unesc(val).trim();
    else if (name === 'UID') ev.uid = val.trim();
    else if (name === 'DESCRIPTION') ev.notes = unesc(val).slice(0, 500);
    else if (name === 'DTSTART') {
      const m = val.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/);
      if (!m) continue;
      if (!m[4] || params.includes('VALUE=DATE')) { ev.date = `${m[1]}-${m[2]}-${m[3]}`; ev.time = null; }
      else if (m[7]) {
        const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
        ev.date = dayKey(d); ev.time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      } else { ev.date = `${m[1]}-${m[2]}-${m[3]}`; ev.time = `${m[4]}:${m[5]}`; }
    }
  }
  return out;
}
