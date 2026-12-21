// On-device quick-capture sorter. No network, no AI: a date/time parser plus a
// rules layer that picks a type (event, reminder, main quest, side quest) and a
// region. Anything it can't place goes to the "needs review" pile.

import { dayKey, addDays, pad } from './dates.js';
import { cleanRule, nextOn } from './repeat.js';

const WEEKDAYS = [
  ['sun', /^sun(day)?$/],
  ['mon', /^mon(day)?$/],
  ['tue', /^tue(s|sday)?$/],
  ['wed', /^wed(s|nesday)?$/],
  ['thu', /^thu(r|rs|rsday)?$/],
  ['fri', /^fri(day)?$/],
  ['sat', /^sat(urday)?$/],
];
const WD_RE = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const EVENT_WORDS = /\b(dentist|doctor|dr\.?|appt|appointment|meeting|mtg|lunch|dinner|breakfast|brunch|coffee|party|class|practice|flight|interview|haircut|concert|standup|stand-up|conference|wedding|game|match|recital|movie|show|session|visit|date night|check-?up|therapy|vet)\b/;
const REMINDER_VERBS = /^(call|text|email|e-mail|remind|remember|buy|pick up|grab|take|check|book|order|renew|schedule|message|ping|water|feed|bring|return|cancel|sign up)\b/;
const QUEST_VERBS = /^(send|submit|finish|file|pay|turn in|grade|write|complete|fix|draft|prep|prepare|plan|update|review|clean|organi[sz]e|build|study|apply|do|make|ship|deliver|edit|print|upload)\b/;
const SIDE_WORDS = /\b(maybe|someday|some day|eventually|look at|look into|research|consider|think about|idea:?|wishlist|would be nice)\b/;
const DEADLINE_WORDS = /\b(by|due|before|deadline)\b/;

// Region keyword lists. Region ids are fixed; their display names are set by
// the player in Settings.
export const REGION_RULES = [
  // Teaching and grading count as work unless changed by hand.
  ['work', /\b(teach|teaching|taught|grade|grading|graded|lesson|lessons|lesson plans?|students?|syllabus|rubric|quiz|quizzes|exams?|essays?|homework|curriculum|unit plan|parent[- ]teacher|iep|faculty|staff meeting|department|school|classroom|sub plans?|period [1-9]|[1-9](?:st|nd|rd|th) period|progress reports?|report cards?|gradebook|canvas)\b/],
  ['people', /\b(lunch|dinner|coffee|drinks|brunch|breakfast) with\b/],
  ['health', /\b(dentist|doctor|dr\.?|gym|run|running|workout|work out|therapy|therapist|pharmacy|meds|medicine|prescription|yoga|physio|check-?up|eye|clinic|vet|walk|sleep|stretch|lift)\b/],
  ['work', /\b(report|meeting|mtg|standup|stand-up|client|boss|office|work|project|deck|slides|grade|grades|lesson|lessons|presentation|invoice|q[1-4]|email|e-mail|inbox|interview|conference|deadline|proposal|budget|students?|syllabus|unit plan)\b/],
  ['people', /\b(mom|mum|dad|mother|father|grandma|grandpa|sister|brother|family|friend|friends|birthday|wedding|party|kids?|son|daughter|wife|husband|partner|date night|aunt|uncle|cousin|neighbou?r)\b/],
  ['home', /\b(bill|bills|rent|mortgage|electric|electricity|water bill|gas bill|internet|laundry|clean|cleaning|groceries|grocery|milk|eggs|bread|trash|recycling|repair|plumber|car|oil change|dishes|house|yard|lawn|garage|furniture|desk|insurance|taxes|bank)\b/],
  ['self', /\b(read|book|learn|course|guitar|piano|hobby|journal|meditate|paint|draw|write|novel|game|games|podcast)\b/],
];

function weekdayIndex(word) {
  const w = word.toLowerCase();
  for (let i = 0; i < WEEKDAYS.length; i++) if (WEEKDAYS[i][1].test(w)) return i;
  return -1;
}

function to24(h, m, ap) {
  h = Number(h); m = Number(m || 0);
  if (ap) {
    ap = ap[0];
    if (ap === 'p' && h < 12) h += 12;
    if (ap === 'a' && h === 12) h = 0;
  }
  if (h > 23 || m > 59) return null;
  return `${pad(h)}:${pad(m)}`;
}

// Guess am/pm for an hour without one: 1–7 is afternoon/evening, 8–11 morning.
// "morning" in the text, or a leading zero ("06:30"), means it is morning.
function guessHour(h, m, morning = false) {
  if (/^0\d/.test(h) || (morning && Number(h) < 12)) return to24(h, m);
  h = Number(h);
  if (h >= 1 && h <= 7) return to24(h, m, 'pm');
  return to24(h, m, h === 12 ? 'pm' : null);
}

export function splitInput(text) {
  return text
    // "Dr. Smith" and "Jan 5, 2028" aren't places to split
    .replace(/\b(dr|mr|mrs|ms|prof|st|jr|sr|vs|appt|apt|ave|mt)\.(?=\s)/gi, '$1\u0001')
    .replace(new RegExp(`\\b(${MONTH_RE}\\.? \\d{1,2}(?:st|nd|rd|th)?),\\s*(?=20\\d\\d\\b)`, 'gi'), '$1 ')
    .split(/\n|;|,(?!\d)|\.\s+(?=[A-Za-z])|\s+(?:and then|then|also)\s+/i)
    .map(s => s.replace(/\u0001/g, '.').trim().replace(/^(?:[-*•]+\s*|\d{1,2}[.)]\s+)+/, '').trim())   // drop bullets and "1." but keep "3 loads", "12/24", "7:30"
    .filter(s => s.length > 1);
}

const NUMS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const WD_LIST = `${WD_RE}s?(?:(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*|\\s*/\\s*|\\s+)${WD_RE}s?)*`;

// Find a repeat phrase: "every day", "daily", "weekdays", "every other week",
// "every 3 days", "every mon and thu", "mondays", "monthly", "every year".
// Returns { rule, match } or null.
export function parseRepeat(low) {
  let m, rule = null;
  const days = s => [...s.matchAll(new RegExp(WD_RE, 'g'))].map(x => weekdayIndex(x[1]));
  if ((m = low.match(new RegExp(`\\bevery (other |second |(\\d{1,2}|two|three|four|five|six) )?(day|week|month|year)s?(?: on ${WD_LIST})?\\b`)))) {
    const n = m[1] ? (/other|second/.test(m[1]) ? 2 : Number(m[2]) || NUMS[m[2]]) : 1;
    rule = { freq: m[3], every: n, days: m[3] === 'week' ? days(m[0].split(' on ')[1] || '') : [] };
  } else if ((m = low.match(new RegExp(`\\bevery (other |second )?${WD_LIST}\\b`)))) {
    rule = { freq: 'week', every: m[1] ? 2 : 1, days: days(m[0]) };
  } else if ((m = low.match(/\b(?:every |each )?(weekday|weekend)s?\b/)) && (m[0].startsWith('e') || m[0].endsWith('s'))) {
    rule = { freq: 'week', every: 1, days: m[1] === 'weekday' ? [1, 2, 3, 4, 5] : [0, 6] };
  } else if ((m = low.match(/\b(daily|every ?day|each day|nightly|every night|every morning|each morning)\b/))) {
    rule = { freq: 'day', every: 1 };
  } else if ((m = low.match(/\b(weekly|biweekly|fortnightly|monthly|yearly|annually)\b/))) {
    const w = m[1];
    rule = w === 'weekly' ? { freq: 'week', every: 1, days: [] } : /biweekly|fortnightly/.test(w) ? { freq: 'week', every: 2, days: [] } : w === 'monthly' ? { freq: 'month', every: 1 } : { freq: 'year', every: 1 };
  } else if ((m = low.match(new RegExp(`\\b(?:on )?(sun|mon|tues|tue|wednes|wed|thurs|thu|fri|satur|sat)days\\b(?:(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*)${WD_RE}s?)*`)))) {
    rule = { freq: 'week', every: 1, days: days(m[0]) };
  }
  if (!rule) return null;
  let match = m[0];
  if (/morning/.test(match) && !/\b(daily|every ?day|each day)\b/.test(match)) match = match; // time handled below
  return { rule, match };
}

// Parse one captured line. `now` is a Date; returns a draft item.
export function parseChunk(raw, now = new Date()) {
  let text = raw.trim();
  let low = text.toLowerCase();
  const today = dayKey(now);
  const cut = []; // regexes whose matches are removed from the title
  let flags = [];
  let date = null, time = null, guessedTime = false;
  const hour = (h, m) => guessHour(h, m, /\bmorning\b/i.test(raw));

  // ---- repeats ("every other week", "weekdays", "daily") ----
  let repeat = null;
  const rp = parseRepeat(low);
  if (rp) {
    repeat = rp.rule;
    const at = low.indexOf(rp.match);
    const after = low.slice(at + rp.match.length).match(/^\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?(?![:\d]|\s*(?:st|nd|rd|th|\/|am|pm|a\.?m|p\.?m|a\b|p\b|days?|weeks?|min|hours?))\b/);
    if (after) time = Number(after[1]) > 12 ? to24(after[1], after[2]) : hour(after[1], after[2]);
    if (/morning/.test(rp.match) && !after) { time = '08:00'; guessedTime = true; }
    if (/night/.test(rp.match) && !after) { time = '21:00'; guessedTime = true; }
    const gone = rp.match + (after ? after[0] : '');
    text = (text.slice(0, at) + ' ' + text.slice(at + gone.length)).replace(/\s{2,}/g, ' ').trim();
    low = text.toLowerCase();
  }

  // ---- place: "at Olive Garden", "@ Home Depot", "at the library" ----
  let place = null;
  {
    const pm = text.match(/(?:^|\s)(?:at|@)\s+((?:the\s+)?(?:[A-Z][\w'’&.-]*|library|gym|park|school|office|church|mall|airport|beach|pool|store|bank|clinic|hospital|station)(?:\s+(?:[A-Z][\w'’&.-]*|of|and|&|on))*)/);
    if (pm && !/^(?:the\s+)?(?:noon|midday|night|home|work)$/i.test(pm[1]) && !/^\d/.test(pm[1])) {
      place = pm[1].replace(/\s+(?:of|and|&|on)$/i, '').trim();
      let end = pm.index + pm[0].length;
      const hr = text.slice(end).match(/^\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?(?![:\d]|\s*(?:st|nd|rd|th|\/|am|pm|a\.?m|p\.?m|days?|weeks?|min|hours?))\b/i);
      if (hr && Number(hr[1]) <= 23) { time = Number(hr[1]) > 12 ? to24(hr[1], hr[2]) : hour(hr[1], hr[2]); end += hr[0].length; }
      text = (text.slice(0, pm.index) + ' ' + text.slice(end)).replace(/\s{2,}/g, ' ').trim();
      low = text.toLowerCase();
    }
  }

  // ---- dates ----
  let m;
  if ((m = low.match(/\b(today|tonight|this evening)\b/))) {
    date = today; cut.push(m[0]);
    if (m[1] !== 'today') { time = '20:00'; guessedTime = true; }
  } else if ((m = low.match(/\b(tomorrow|tmrw|tmr|tmw)\b/))) {
    date = addDays(today, 1); cut.push(m[0]);
  } else if ((m = low.match(new RegExp(`\\b(?:on )?${WD_RE} (?:of )?next week\\b`)) || low.match(new RegExp(`\\bnext week (?:on )?${WD_RE}\\b`)))) {
    const monday = addDays(today, 7 - (now.getDay() + 6) % 7);
    date = addDays(monday, (weekdayIndex(m[1]) + 6) % 7); cut.push(m[0]);
  } else if ((m = low.match(/\bnext week\b/))) {
    const dow = (now.getDay() + 6) % 7;
    date = addDays(today, 7 - dow); cut.push(m[0]);
  } else if ((m = low.match(new RegExp(`\\bin (\\d{1,2}|an?|${Object.keys(NUMS).join('|')}) (day|week|month)s?\\b`)))) {
    const n = /^an?$/.test(m[1]) ? 1 : NUMS[m[1]] || Number(m[1]);
    if (m[2] === 'month') {
      const last = new Date(now.getFullYear(), now.getMonth() + n + 1, 0).getDate();
      date = dayKey(new Date(now.getFullYear(), now.getMonth() + n, Math.min(now.getDate(), last)));
    } else date = addDays(today, n * (m[2] === 'week' ? 7 : 1));
    cut.push(m[0]);
  } else if ((m = low.match(new RegExp(`\\b(next |this |on )?${WD_RE}\\b`)))) {
    const target = weekdayIndex(m[2]);
    let diff = (target - now.getDay() + 7) % 7;
    if (m[1] && m[1].trim() === 'next' && diff === 0) diff = 7;
    date = addDays(today, diff);
    cut.push(m[0]);
  } else if ((m = low.match(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])(?:\/(20\d\d|\d\d))?\b/))) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : now.getFullYear();
    let d = new Date(y, Number(m[1]) - 1, Number(m[2]));
    if (!m[3] && dayKey(d) < today) d = new Date(y + 1, Number(m[1]) - 1, Number(m[2]));
    date = dayKey(d); cut.push(m[0]);
  } else if ((m = low.match(new RegExp(`\\b${MONTH_RE}\\.? (\\d{1,2})(?:st|nd|rd|th)?(?: (20\\d\\d))?\\b`)) ||
              low.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTH_RE}(?: (20\\d\\d))?\\b`)))) {
    const monWord = isNaN(m[1]) ? m[1] : m[2];
    const dayNum = isNaN(m[1]) ? m[2] : m[1];
    const mi = MONTHS.indexOf(monWord.slice(0, 3));
    let d = new Date(Number(m[3]) || now.getFullYear(), mi, Number(dayNum));
    if (!m[3] && dayKey(d) < today) d = new Date(now.getFullYear() + 1, mi, Number(dayNum));
    date = dayKey(d); cut.push(m[0]);
  }

  // A bare number right next to a date word is a time: "by fri 5",
  // "today 7", "7:30 tomorrow", "dinner 7 tonight".
  if (date && m && m.index != null) {
    const dw = m[0], at = m.index;
    const after = low.slice(at + dw.length).match(/^\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?(?![:\d]|\s*(?:st|nd|rd|th|\/|am|pm|a\.?m|p\.?m|a\b|p\b|days?|weeks?|min|hours?))\b/);
    const before = low.slice(0, at).match(/(?:\bat\s+)?\b(\d{1,2})(?::(\d{2}))?\s+$/);
    const hit = after || before;
    if (hit && Number(hit[1]) <= 23) {
      time = Number(hit[1]) > 12 ? to24(hit[1], hit[2]) : hour(hit[1], hit[2]);
      if (guessedTime) { guessedTime = false; }
      if (/tonight|evening/.test(dw) && Number(hit[1]) < 12) time = to24(hit[1], hit[2], 'pm');
      const i = cut.indexOf(dw);
      cut[i] = after ? dw + after[0] : before[0] + dw;
      if (Number(hit[1]) >= 1 && Number(hit[1]) <= 11 && !hit[2]) flags.push(`Read ${hit[1]}${hit[2] ? ':' + hit[2] : ''} as ${fmt12(time)}. Change it?`);
    }
  }

  // ---- times ----
  if (!time) {
    if ((m = low.match(/\b(?:at |@ ?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|a|p)\b/))) {
      time = to24(m[1], m[2], m[3]); cut.push(m[0]);
    } else if ((m = low.match(/\b(?:at |@ ?)?([01]?\d|2[0-3]):([0-5]\d)\b/))) {
      time = Number(m[1]) >= 13 || m[1] === '0' ? to24(m[1], m[2]) : hour(m[1], m[2]);
      cut.push(m[0]);
      if (/^[1-7]$/.test(m[1])) flags.push(`Read ${m[1]}:${m[2]} as ${fmt12(time)}. Change it?`);
    } else if ((m = low.match(/\b(?:at|@)\s*(\d{1,2})\b/))) {
      time = hour(m[1]); cut.push(m[0]);
      flags.push(`Read "${m[0].trim()}" as ${fmt12(time)}. Change it?`);
    } else if ((m = low.match(/\b(noon|midday)\b/))) {
      time = '12:00'; cut.push(m[0]);
    } else if ((m = low.match(/\b(?:in the |this )?(morning|afternoon|evening)\b/))) {
      time = { morning: '09:00', afternoon: '14:00', evening: '18:00' }[m[1]];
      guessedTime = true; cut.push(m[0]);
    }
  }
  if (time && !guessedTime) {
    // drop any leftover period word ("tonight" handled above)
    const p = low.match(/\b(?:in the |this )?(morning|afternoon|evening)\b/);
    if (p) cut.push(p[0]);
  }
  if (guessedTime && time) flags.push(`No exact time given. I picked ${fmt12(time)}. Change it?`);

  // ---- type ----
  const deadline = DEADLINE_WORDS.test(low) && (date || time);
  const lead = low.replace(/^(maybe|remind me to|remember to|need to|i need to|have to|gotta|must|todo:?|to do:?)\s+/, '');
  let type;
  if (SIDE_WORDS.test(low) && !deadline) type = 'side';
  else if (deadline || /!\s*$/.test(text) || /\b(must|urgent|asap)\b/.test(low)) type = 'main';
  else if (date || time) {
    if (EVENT_WORDS.test(low) && time) type = 'event';
    else if (REMINDER_VERBS.test(lead)) type = 'reminder';
    else if (QUEST_VERBS.test(lead)) type = 'main';
    else if (EVENT_WORDS.test(low)) type = 'event';
    else if (time) type = 'event';
    else type = 'reminder';
  } else if (QUEST_VERBS.test(lead) || REMINDER_VERBS.test(lead)) type = 'side';
  else type = 'review';

  if (repeat && (type === 'review' || (type === 'event' && !EVENT_WORDS.test(low)))) type = 'side';
  if ((m = low.match(/\b(asap|urgent)\b/))) { cut.push(m[0]); if (!date) date = today; }
  if (type === 'main' && !date && time) date = today;
  if ((type === 'event' || type === 'reminder') && !date && time) date = today;

  // Default times
  if (type === 'main' && date && !time) { time = '17:00'; flags.push('No time given. Due 5:00 PM. Change it?'); }
  if (type === 'reminder' && date && !time) { time = '09:00'; flags.push('No time given. I picked 9:00 AM. Change it?'); }
  if (type === 'event' && date && !time) flags.push('No time given. Set as all day.');
  if (date && date < today) flags.push('That date is in the past. Check it?');

  // ---- region ----
  let region = null;
  for (const [id, re] of REGION_RULES) if (re.test(low)) { region = id; break; }
  if (!region) {
    region = type === 'review' ? null : 'self';
  }

  // ---- title ----
  let title = text;
  for (const c of cut) {
    const i = title.toLowerCase().indexOf(c.toLowerCase());
    if (i >= 0) title = title.slice(0, i) + ' ' + title.slice(i + c.length);
  }
  title = title
    .replace(/^\s*(maybe|remind me to|remember to|need to|i need to|have to|gotta|todo:?|to do:?)\s+/i, '')
    .replace(/\b(by|due|before|on|at|deadline)\s*$/i, '')
    .replace(/\s+(by|due|before|on|at)\s+(?=$)/i, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/^[\s,.-]+|[\s,.-]+$/g, '')
    .replace(/!+$/, '');
  title = title.replace(/\s+(by|due|before|on|at)$/i, '').trim();
  if (!title) title = text;
  if (title) title = title[0].toUpperCase() + title.slice(1);

  if (repeat) {
    repeat = cleanRule(repeat, date || today);
    // start on the first day it actually happens
    date = nextOn(repeat, date || today, date || today) || date || today;
    flags = flags.filter(f => !/past/.test(f));
  }
  return { title, type, region, date, time, repeat, place, flags, raw };
}

function fmt12(t) {
  let [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${pad(m)} ${ap}`;
}

export function sortInput(text, now = new Date()) {
  return splitInput(text).map(s => parseChunk(s, now));
}
