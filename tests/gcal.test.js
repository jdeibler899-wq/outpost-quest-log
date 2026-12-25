import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, hashItem, toEvent, toPatch, fromEvent, FMT } from '../js/gcal.js';

const win = { from: '2026-12-01', to: '2027-04-01' };
const item = (o = {}) => ({ id: 'a', title: 'Dentist', type: 'event', date: '2026-12-20', time: '09:00', region: 'self', ...o });
const gev = (o = {}) => ({ id: 'g1', status: 'confirmed', updated: 'U1', summary: 'Dentist', start: { dateTime: '2026-12-20T09:00:00-05:00' }, end: { dateTime: '2026-12-20T10:00:00-05:00' }, ...o });
const run = (items, map, events, extra = {}) => plan({ items, map, events, ...win, today: '2026-12-25', undated: false, ...extra });

test('new dated items are created in Google, undated and review ones are not', () => {
  const ops = run([item(), item({ id: 'b', date: null }), item({ id: 'c', type: 'review' })], {}, []);
  assert.deepEqual(ops.create.map(i => i.id), ['a']);
});

test('old items are not dumped into Google', () => {
  assert.equal(run([item({ date: '2026-01-01' })], {}, []).create.length, 0);
});

test('quests can be kept out of Google', () => {
  const ops = plan({ items: [item({ type: 'main' })], map: {}, events: [], ...win, pushQuests: false });
  assert.equal(ops.create.length, 0);
});

test('a Google event we have not seen is pulled in', () => {
  const ops = run([], {}, [gev()]);
  assert.equal(ops.pullNew.length, 1);
  assert.equal(ops.pullNew[0].f.title, 'Dentist');
});

test('cancelled events and our own instances are not pulled in', () => {
  const ops = run([], { a: { v: FMT, g: 'm1', upd: 'x', h: 'x' } }, [gev({ status: 'cancelled' }), gev({ id: 'm1_2', recurringEventId: 'm1' })]);
  assert.equal(ops.pullNew.length, 0);
});

test('local edit goes to Google, Google edit comes here, both -> local wins', () => {
  const it = item();
  const m = { a: { v: FMT, g: 'g1', upd: 'U1', h: hashItem(it) } };
  assert.equal(run([it], m, [gev()]).update.length + run([it], m, [gev()]).pull.length, 0);
  assert.equal(run([item({ title: 'Dentist 2' })], m, [gev()]).update.length, 1);
  assert.equal(run([it], m, [gev({ updated: 'U2' })]).pull.length, 1);
  const both = run([item({ title: 'X' })], m, [gev({ updated: 'U2' })]);
  assert.equal(both.update.length, 1); assert.equal(both.pull.length, 0);
});

test('delete in Google drops the local item; delete here removes the Google event', () => {
  const it = item();
  const m = { a: { v: FMT, g: 'g1', upd: 'U1', h: hashItem(it) } };
  assert.equal(run([it], m, [gev({ status: 'cancelled' })]).dropLocal.length, 1);
  assert.equal(run([], m, [gev()]).remove.length, 1);
  // edited here after Google deleted it: keep it, recreate
  assert.equal(run([item({ title: 'new' })], m, [gev({ status: 'cancelled' })]).create.length, 1);
});

test('an event missing from the list is checked with Google before anything is deleted', () => {
  const it = item();
  const m = { a: { v: FMT, g: 'g1', upd: 'U1', h: hashItem(it) } };
  const ops = run([it], m, []);
  assert.equal(ops.dropLocal.length, 0); assert.equal(ops.verify.length, 1);
});

test('missing event outside the window is left alone', () => {
  const it = item({ date: '2027-09-01' });
  const m = { a: { v: FMT, g: 'g1', upd: 'U1', h: hashItem(it) } };
  assert.equal(run([it], m, []).dropLocal.length, 0);
});

test('lost map relinks to our tagged event instead of duplicating', () => {
  const ops = run([item()], {}, [gev({ extendedProperties: { private: { outpostId: 'a' } } })]);
  assert.equal(ops.relink.length, 1); assert.equal(ops.create.length, 0); assert.equal(ops.pullNew.length, 0);
});

test('event conversion round trip', () => {
  const body = toEvent(item({ type: 'main', done: true, place: 'Office' }), [{ id: 'self', name: 'Homestead' }], 'America/New_York');
  assert.equal(body.summary, 'Dentist ✓');
  assert.equal(body.colorId, '11');
  assert.equal(toEvent(item({ type: 'side' }), [], 'UTC').colorId, '9');
  assert.equal(toEvent(item(), [], 'UTC').colorId, undefined);
  assert.equal(body.start.dateTime, '2026-12-20T09:00:00');
  assert.equal(body.end.dateTime, '2026-12-20T09:15:00');
  const allDay = toEvent(item({ time: null }), [], 'UTC');
  assert.deepEqual(allDay.end, { date: '2026-12-21' });
  const f = fromEvent({ id: 'x', summary: 'Main quest: Dentist ✓', start: { date: '2026-12-20' } });
  assert.equal(f.title, 'Dentist'); assert.equal(f.date, '2026-12-20'); assert.equal(f.time, null);
});

test('repeating quest gets an RRULE', () => {
  const body = toEvent(item({ repeat: { freq: 'week', every: 1, days: [1], end: '2027-01-31' } }), [], 'UTC');
  assert.match(body.recurrence[0], /^RRULE:FREQ=WEEKLY;BYDAY=MO;UNTIL=20270131T235959Z$/);
});

test('undated open side quests and reminders go to Google as all-day items on today', () => {
  const side = item({ id: 's', type: 'side', date: null, time: null }), rem = item({ id: 'r', type: 'reminder', date: null, time: null });
  const ops = run([side, rem, item({ id: 'd', type: 'side', date: null, done: true })], {}, [], { undated: true });
  assert.deepEqual(ops.create.map(i => [i.id, i.date]), [['s', '2026-12-25'], ['r', '2026-12-25']]);
  assert.equal(run([side], {}, [], { undated: false }).create.length, 0);
});

test('an undated item moves to the new today, and stays put once done', () => {
  const side = item({ id: 's', type: 'side', date: null, time: null });
  const m = { s: { v: FMT, g: 'g1', upd: 'U1', u: '2026-12-24', h: hashItem({ ...side, date: '2026-12-24' }) } };
  const ev = gev({ start: { date: '2026-12-24' }, end: { date: '2026-12-25' } });
  assert.equal(run([side], m, [ev], { undated: true }).update.length, 1);
  const done = { ...side, done: true };
  const ops = run([done], m, [ev], { undated: true });
  assert.equal(ops.update[0].item.date, '2026-12-24');
});

test('an undated item deleted from Google is kept and stops being sent', () => {
  const side = item({ id: 's', type: 'side', date: null, time: null });
  const m = { s: { v: FMT, g: 'g1', upd: 'U1', u: '2026-12-25', h: hashItem({ ...side, date: '2026-12-25' }) } };
  const ops = run([side], m, [gev({ status: 'cancelled' })], { undated: true });
  assert.equal(ops.skip.length, 1); assert.equal(ops.dropLocal.length, 0);
  assert.equal(run([{ ...side, noCal: true }], {}, [], { undated: true }).create.length, 0);
});

test('events linked before the color look are refreshed once, with title and color', () => {
  const it = item({ type: 'main' });
  const old = { a: { g: 'g1', upd: 'U1', h: hashItem(it) } };
  const ops = run([it], old, [gev({ summary: 'Main quest: Dentist' })]);
  assert.equal(ops.update.length, 1); assert.equal(ops.update[0].force, true);
  const body = toPatch(it, old.a.h, [], 'UTC', null, true);
  assert.equal(body.summary, 'Dentist'); assert.equal(body.colorId, '11'); assert.equal(body.start, undefined);
  assert.equal(run([it], { a: { ...old.a, v: FMT } }, [gev()]).update.length, 0);
});
