// Mistakes found in the December 2026 review, so they can't come back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stamp, merge } from '../js/sync.js';
import { undoStep } from '../js/undo.js';
import { newState, complete, rollover, weekReport } from '../js/game.js';
import { parseChunk, sortInput } from '../js/parser.js';
import { check, applyChange } from '../js/claude.js';
import { alertsBetween } from '../js/notify.js';
import { sync, toPatch, hashItem, toEvent } from '../js/gcal.js';

const clone = s => JSON.parse(JSON.stringify(s));
const MON = (h = 9, m = 0) => new Date(2026, 11, 21, h, m), TUE = (h = 9) => new Date(2026, 11, 22, h);
const quest = (id, o = {}) => ({ id, title: id, type: 'main', region: 'work', date: '2026-12-21', time: '17:00', notes: '', done: false, ...o });
function shared(...items) { const s = newState(MON()); s.items.push(...items); return stamp(null, s, +MON()); }

test('opening an old copy on a second device keeps points and finished quests', () => {
  const base = shared(quest('a')), laptop = clone(base), phone = clone(base);
  complete(laptop, 'a', MON(15)); stamp(base, laptop, +MON(15));
  rollover(phone, TUE()); stamp(base, phone, +TUE());       // the phone thinks it was missed
  for (const m of [merge(phone, laptop), merge(laptop, phone)]) {
    assert.equal(m.items[0].done, true);
    assert.equal(m.items[0].penalized, null);
    assert.deepEqual([m.stats.xp, m.stats.scrip, m.stats.threat, m.stats.happiness, m.stats.missStreak], [40, 25, 0, 72, 0]);
    assert.equal(m.log.filter(l => l.kind === 'miss').length, 0);
    assert.deepEqual(merge(m, m), m);
    assert.deepEqual(merge(m, phone).stats, m.stats);        // merging again changes nothing
  }
});

test('points earned on two devices add up, and a day closed on both counts once', () => {
  const base = shared(quest('a'), quest('b'), quest('c')), x = clone(base), y = clone(base);
  complete(x, 'a', MON(10)); stamp(base, x, +MON(10));
  complete(y, 'b', MON(11)); stamp(base, y, +MON(11));
  assert.equal(merge(x, y).stats.xp, 80);
  const m = merge(x, y), p = clone(m), q = clone(m);
  rollover(p, TUE()); stamp(m, p, +TUE()); rollover(q, TUE(10)); stamp(m, q, +TUE(10));
  const z = merge(p, q);
  assert.equal(z.log.filter(l => l.kind === 'miss').length, 1);
  assert.equal(z.stats.threat, 20);
});

test('a new device takes the synced settings and re-saving is not an edit', () => {
  const cloud = shared(quest('a')); const named = clone(cloud); named.settings.regions[0].name = 'School'; stamp(cloud, named, +MON(12));
  const fresh = newState(TUE());
  assert.equal(merge(fresh, named).settings.regions[0].name, 'School');
  const used = clone(fresh); used.items.push(quest('n')); stamp(fresh, used, +TUE());
  const m = merge(used, named);
  assert.equal(m.settings.regions[0].name, 'School'); assert.equal(m.items.length, 2);
  assert.equal(stamp(named, clone(named), +TUE()).savedAt, named.savedAt);
});

test('undo only takes back its own change', () => {
  let s = shared(quest('a')); const before = clone(s);
  complete(s, 'a', MON(10)); stamp(before, s, +MON(10)); const after = clone(s);
  const other = clone(before); other.items.push(quest('phone')); stamp(before, other, +MON(11));
  s = merge(s, other); const prev = clone(s);
  s = undoStep(s, before, after, +MON(12)); stamp(prev, s, +MON(12));
  assert.deepEqual(s.items.map(i => [i.id, i.done]), [['a', false], ['phone', false]]);
  const m = merge(s, prev);                                   // the cloud still has the undone entry
  assert.equal(m.items.length, 2); assert.equal(m.items.find(i => i.id === 'a').done, false);
  assert.equal(m.stats.xp, 0); assert.equal(weekReport(m, MON(12)).xp, 0);
});

test('undoing a delete brings the task back everywhere', () => {
  let s = shared(quest('a')); const before = clone(s);
  s.items = []; stamp(before, s, +MON(10)); const cloud = clone(s);
  s = undoStep(s, before, clone(s), +MON(11)); stamp(cloud, s, +MON(11));
  assert.equal(merge(cloud, s).items.length, 1);
});

test('a reset or restore replaces older data but keeps later edits', () => {
  const old = shared(quest('a')); complete(old, 'a', MON(10)); stamp(clone(old), old, +MON(10));
  const reset = Object.assign(newState(MON(12)), { resetAt: +MON(12), deleted: {} }); stamp(old, reset, +MON(12));
  const late = clone(old), was = clone(old); late.items.push(quest('later')); stamp(was, late, +MON(13));
  const m = merge(reset, late);
  assert.deepEqual(m.items.map(i => i.id), ['later']); assert.equal(m.stats.xp, 0); assert.equal(m.log.length, 0);
});

test('moving a missed quest through Claude gives it a fresh deadline', () => {
  const s = shared(quest('a', { date: '2026-12-20', penalized: '2026-12-20' }));
  applyChange(s, check(s, { id: 'op12345', op: 'update', itemId: 'a', set: { date: '2026-12-23' } }).change, complete, '2026-12-21', MON());
  assert.equal(s.items[0].penalized, null);
});

test('moving a task later the same day gives it a new alert', () => {
  const keys = time => alertsBetween({ settings: { notify: { on: true, lead: 0 } } }, (s, d) => d === '2026-12-21' ? [quest('a', { time })] : [], +MON(0), +MON(23)).map(a => a.key);
  assert.notDeepEqual(keys('12:00'), keys('15:00'));
});

test('quick add reads leading numbers, times, titles and weeks', () => {
  const p = t => { const d = sortInput(t, MON(10)); assert.equal(d.length, 1, t); return [d[0].title, d[0].date, d[0].time]; };
  assert.deepEqual(p('12/24 party at 6pm'), ['Party', '2026-12-24', '18:00']);
  assert.deepEqual(p('3 loads of laundry today at 4'), ['3 loads of laundry', '2026-12-21', '16:00']);
  assert.deepEqual(p('8am staff meeting tomorrow'), ['Staff meeting', '2026-12-22', '08:00']);
  assert.deepEqual(p('dinner with sam at 6:30'), ['Dinner with sam', '2026-12-21', '18:30']);
  assert.deepEqual(p('flight tomorrow at 06:30'), ['Flight', '2026-12-22', '06:30']);
  assert.deepEqual(p('gym tomorrow morning at 6:30'), ['Gym', '2026-12-22', '06:30']);
  assert.deepEqual(p('Dr. Smith appointment fri 3pm'), ['Dr. Smith appointment', '2026-12-25', '15:00']);
  assert.deepEqual(p('dentist in 2 weeks at 3pm'), ['Dentist', '2027-01-04', '15:00']);
  assert.deepEqual(p('lunch with mom friday next week at noon'), ['Lunch with mom', '2027-01-01', '12:00']);
  assert.deepEqual(p('trip Jan 5, 2028'), ['Trip', '2028-01-05', '09:00']);
  assert.deepEqual(sortInput('1. call mom\n2) buy milk\n- fix bike', MON()).map(d => d.title), ['Call mom', 'Buy milk', 'Fix bike']);
  assert.equal(parseChunk('gym every morning at 6:30', MON()).time, '06:30');
});

// ---------- Google Calendar, against a stand-in ----------
function google(events) {
  const calls = [];
  globalThis.fetch = async (u, o) => {
    const id = decodeURIComponent(u.split('?')[0].split('/').pop()), body = o.body && JSON.parse(o.body);
    calls.push({ method: o.method, id, body });
    const ok = x => ({ ok: true, status: 200, json: async () => x });
    if (o.method === 'GET') return id === 'events' ? ok({ items: events() }) : { ok: false, status: 404 };
    if (o.method === 'DELETE') return { ok: true, status: 204 };
    return ok({ id: o.method === 'POST' ? 'new' + calls.length : id, updated: 'u' + calls.length, ...body });
  };
  return { writes: () => calls.splice(0).filter(c => c.method !== 'GET') };
}
const opt = { today: '2026-12-21', tz: 'America/New_York', mkItem: f => ({ title: f.title, type: 'event', region: 'work', date: f.date, time: f.time, dur: f.dur, days: f.days, notes: f.notes, place: f.place, done: false }) };
const meeting = { id: 'G1', updated: '1', summary: 'Staff meeting', description: 'x'.repeat(900), attendees: [{ email: 'a@b.c' }], hangoutLink: 'meet', start: { date: '2026-12-22' }, end: { date: '2026-12-25' } };

test('calendar: edits send only what changed, and checking off an event sends nothing', async () => {
  const s = newState(MON()), g = google(() => [meeting]);
  await sync('t', () => s, opt); assert.equal(g.writes().length, 0);
  s.items[0].done = true; await sync('t', () => s, opt); assert.equal(g.writes().length, 0);
  s.items[0].title = 'Staff mtg'; await sync('t', () => s, opt);
  assert.deepEqual(g.writes(), [{ method: 'PATCH', id: 'G1', body: { summary: 'Staff mtg' } }]);
  const moved = { ...s.items[0], date: '2026-12-23' };
  assert.equal(toPatch(moved, hashItem(s.items[0]), [], 'UTC', meeting).end.date, '2026-12-26', 'still three days long');
});

test('calendar: tidying old items keeps the event, deleting one removes it', async () => {
  const s = newState(MON()), g = google(() => []);
  s.items.push(quest('old', { date: '2026-08-01', done: true, doneDay: '2026-08-01' }), quest('new', { date: '2026-12-22' }));
  s.gcal = { map: { old: { g: 'GO', upd: '1', h: hashItem(s.items[0]), d: '2026-08-01' }, new: { g: 'GN', upd: '1', h: hashItem(s.items[1]), d: '2026-12-22' } } };
  rollover(s, TUE()); assert.equal(s.items.length, 1);
  s.items = []; await sync('t', () => s, opt);
  assert.deepEqual(g.writes().map(c => [c.method, c.id]), [['DELETE', 'GN']]);
  assert.deepEqual(s.gcal.map, {});
});

test('calendar: repeating edits reach Google, region names stay out of notes, two devices make one item', async () => {
  let evs = []; const g = google(() => evs), s = newState(MON());
  s.items.push(quest('r', { repeat: { freq: 'day', every: 1, end: null } }), quest('q', { date: '2026-12-22', notes: 'hello' }));
  await sync('t', () => s, opt); g.writes();
  const { r, q } = s.gcal.map;
  evs = [{ id: r.g + '_1', recurringEventId: r.g, updated: '1', extendedProperties: { private: { outpostId: 'r' } }, start: { date: '2026-12-22' } },
    { id: q.g, updated: 'z', ...toEvent({ ...s.items[1], time: '11:00' }, s.settings.regions, 'America/New_York') }];
  s.items[0].time = '07:00'; await sync('t', () => s, opt);
  const w = g.writes(); assert.deepEqual(w.map(c => [c.method, c.id]), [['PATCH', r.g]]); assert.equal(w[0].body.start.dateTime, '2026-12-21T07:00:00');
  assert.equal(s.items[1].notes, 'hello');

  evs = [meeting]; const a = newState(MON()), b = newState(MON());
  await sync('t', () => a, opt); await sync('t', () => b, opt); stamp(null, a, 1000); stamp(null, b, 2000); b.gcal = { map: {} };
  const m = merge(a, b); assert.equal(m.items.length, 1);
  await sync('t', () => m, opt); assert.equal(m.items.length, 1); assert.equal(g.writes().length, 0);
});

test('calendar: a sync from another device while waiting is kept', async () => {
  let s = newState(MON()); s.items.push(quest('q', { date: '2026-12-22' }));
  google(() => { const n = clone(s); n.items.push(quest('x', { date: '2026-12-23' })); s = n; return []; });
  await sync('t', () => s, opt);
  assert.deepEqual(Object.keys(s.gcal.map).sort(), ['q', 'x']);
});
