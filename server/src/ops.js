// The changes Claude may ask for. The app checks them again when it applies
// them; checking here lets Claude hear about a mistake right away. There is
// deliberately no way to delete anything.

const KINDS = ['main', 'side', 'event', 'reminder'];
// a real day, so 2026-02-30 is turned away
function realDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const isTime = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

function text(value, name, max = 500) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is missing`);
  if (value.length > max) throw new Error(`${name} is too long`);
  return value.trim();
}

// The fields a quest or suggestion may carry. `nullable`: an update may clear a date or time.
function fields(o, out, nullable) {
  if (o.title !== undefined) out.title = text(o.title, 'title');
  if (o.date !== undefined) {
    if (!(nullable && o.date === null) && !realDate(o.date)) throw new Error('date must be a real day, YYYY-MM-DD');
    out.date = o.date;
  }
  if (o.time !== undefined) {
    if (!(nullable && o.time === null) && !isTime(o.time)) throw new Error('time must be HH:MM, 24-hour');
    out.time = o.time;
  }
  if (o.notes !== undefined) {
    if (typeof o.notes !== 'string' || o.notes.length > 4000) throw new Error('notes must be text under 4000 characters');
    out.notes = o.notes;
  }
  return out;
}

function type(o, out) {
  if (o.type === undefined) return;
  if (!KINDS.includes(o.type)) throw new Error(`type must be one of ${KINDS.join(', ')}`);
  out.type = o.type;
}

// Ids the app will give to what a change adds, so Claude can use them at once
// and two devices can't add the same thing twice.
export const addedId = (change, n) => `c-${change}-${n}`;

// What exists now: the last copy from the app plus what is still waiting.
export function known(snapshot, waiting) {
  const quests = new Set((snapshot?.quests || []).map(q => q.id));
  const lists = new Map((snapshot?.lists || []).map(l => [l.id, l.name.toLowerCase()]));
  const items = new Set((snapshot?.lists || []).flatMap(l => l.items.map(i => i.id)));
  const have = { quests, lists, items };
  for (const c of waiting) c.ops.forEach((o, n) => remember(have, c.id, o, n));
  return have;
}

function remember(have, change, o, n) {
  if (o.op === 'add') have.quests.add(addedId(change, n));
  if (o.op === 'addList' && ![...have.lists.values()].includes(o.name.toLowerCase())) have.lists.set(o.name.toLowerCase(), o.name.toLowerCase());
  if (o.op === 'addItems') o.items.forEach((_, k) => have.items.add(`${addedId(change, n)}-${k}`));
}

function one(o, have) {
  const quest = () => { if (!have.quests.has(o.id)) throw new Error('no quest with that id'); return o.id; };
  switch (o.op) {
    case 'add': {
      const out = fields(o, { op: 'add' });
      type(o, out);
      if (!out.title) throw new Error('title is missing');
      return out;
    }
    case 'update': {
      const out = fields(o, { op: 'update', id: quest() }, true);
      type(o, out);
      return out;
    }
    case 'done': return { op: 'done', id: quest() };
    case 'addList': return { op: 'addList', name: text(o.name, 'name', 100) };
    case 'addItems': {
      const name = text(o.list, 'list', 100);
      if (!have.lists.has(name) && ![...have.lists.values()].includes(name.toLowerCase())) throw new Error('no list with that name');
      const items = [].concat(o.items ?? []).map(i => text(i, 'item', 200).replace(/\s*[\n,]+\s*/g, ' '));
      if (!items.length || items.length > 100) throw new Error('items are missing, or more than 100');
      return { op: 'addItems', list: name, items };
    }
    case 'checkItem': {
      if (!have.items.has(o.id)) throw new Error('no list item with that id');
      return { op: 'checkItem', id: o.id, done: o.done !== false };
    }
    case 'suggest': {
      const out = fields(o, { op: 'suggest' });
      type(o, out);
      if (!out.title) throw new Error('title is missing');
      if (o.link !== undefined) {
        const link = text(o.link, 'link', 2000);
        if (!/^https:\/\//i.test(link)) throw new Error('link must start with https://');
        out.link = link;
      }
      if (o.sourceId !== undefined) out.sourceId = text(o.sourceId, 'sourceId', 200);
      return out;
    }
    default: throw new Error('unknown op; use add, update, done, addList, addItems, checkItem or suggest');
  }
}

// All or nothing, so a half-wrong request can simply be sent again.
export function check(ops, change, snapshot, waiting) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 100) throw new Error('give a list of 1 to 100 changes');
  const have = known(snapshot, waiting);
  return ops.map((o, n) => {
    try {
      const clean = one(o || {}, have);
      remember(have, change, clean, n);
      return clean;
    } catch (e) { throw new Error(`change ${n + 1}: ${e.message}. Nothing was saved.`); }
  });
}
