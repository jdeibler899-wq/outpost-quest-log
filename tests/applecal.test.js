// Apple Calendar sync in the iPhone and Mac apps (native/core/applecal.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../native/core/core.js';
import { newState, today } from '../js/game.js';
import { addDays } from '../js/dates.js';

const T = today(newState());
const state = () => JSON.parse(core.dump());
const item = t => state().items.find(i => i.title === t);
const add = (title, o = {}) => core.addDraft({ ...core.blankDraft(T, null), title, ...o });
const CALS = ['main', 'side', 'other', 'default'];

// a pretend calendar that two devices share
function calendar() {
  let events = [], n = 0;
  const device = () => {
    const seen = new Set();
    return (shown = events, calendars = CALS) => {
      shown.forEach(e => seen.add(e.own || e.ref));
      const { writes, changed } = core.calendarSync({ events: structuredClone(shown), seen: [...seen], calendars });
      for (const w of writes) {
        if (w.op === 'delete') events = events.filter(e => e.ref !== w.ref);
        else if (w.op === 'create') { events.push({ ...w.event, own: w.own, ref: `ref${++n}` }); seen.add(w.own); }
        else events = events.map(e => e.ref === w.ref ? { ...e, ...w.event } : e);
      }
      return { writes, changed };
    };
  };
  return { device, get events() { return events; }, put: e => events.push({ ref: `ref${++n}`, own: null, time: null, dur: null, days: 1, notes: '', place: '', ...e }),
    edit: (title, patch) => Object.assign(events.find(e => e.title === title), patch), remove: title => { events = events.filter(e => e.title !== title); } };
}
const setup = () => { core.load(null); const cal = calendar(); return { cal, sync: cal.device() }; };

test('dated quests go to their own calendars once', () => {
  const { cal, sync } = setup();
  add('Grade essays'); add('Sort garage', { type: 'side', time: '15:00' }); add('Someday', { date: null, type: 'side' });
  sync();
  assert.deepEqual(cal.events.map(e => [e.title, e.cal]).sort(), [['Grade essays', 'main'], ['Sort garage', 'side']]);
  assert.deepEqual(sync(), { writes: [], changed: false });
});

test('edits and deletes travel both ways', () => {
  const { cal, sync } = setup();
  add('Call dentist'); add('Pay rent'); sync();
  cal.edit('Call dentist', { date: addDays(T, 2), time: '09:30', dur: 30 }); sync();
  assert.deepEqual([item('Call dentist').date, item('Call dentist').time], [addDays(T, 2), '09:30']);
  core.finish(item('Pay rent').id); sync();
  assert.ok(cal.events.some(e => e.title === 'Pay rent ✓'));
  cal.remove('Pay rent ✓'); sync();
  assert.equal(item('Pay rent'), undefined);
  core.remove(item('Call dentist').id); sync();
  assert.equal(cal.events.length, 0);
  assert.equal(state().items.length, 0);
});

test('a calendar that has not arrived on a second device removes nothing and doubles nothing', () => {
  const { cal, sync } = setup();
  add('Staff meeting'); sync();
  const linked = core.dump(), second = cal.device();
  core.load(linked);
  assert.deepEqual(second([]), { writes: [], changed: false });
  assert.equal(state().items.length, 1);
  second();
  assert.equal(cal.events.length, 1);
});

test('two events made for one quest become one', () => {
  const { cal, sync } = setup();
  add('Morning run'); const before = core.dump(); sync();
  core.load(before); cal.device()([]);                     // the other device, not yet told
  assert.equal(cal.events.length, 2);
  sync();
  assert.equal(cal.events.length, 1);
  assert.equal(state().items.length, 1);
});

test('events made in Calendar come in, without doubling copies already there', () => {
  const { cal, sync } = setup();
  add('Dinner with Sam', { time: '18:00' }); add('Buy bulbs', { date: null, type: 'side' });
  cal.put({ cal: 'default', title: 'Dinner with Sam', date: T, time: '18:00', dur: 15 });   // the website's Google copy
  cal.put({ cal: 'default', title: 'Buy bulbs', date: T });
  cal.put({ cal: 'default', title: 'Parent night', date: addDays(T, 1), time: '19:00', dur: 60 });
  cal.put({ cal: 'side', title: 'Wash car', date: T });
  sync(); sync();
  assert.deepEqual(state().items.map(i => [i.title, i.type]).sort(), [['Buy bulbs', 'side'], ['Dinner with Sam', 'main'], ['Parent night', 'event'], ['Wash car', 'side']]);
  assert.equal(cal.events.filter(e => e.title === 'Wash car').length, 1);
});

test('an event brought in before the backup is dropped once the quest arrives', () => {
  const { cal, sync } = setup();
  cal.put({ cal: 'default', title: 'Return books', date: T });
  sync(); add('Return books'); sync(); sync();
  assert.equal(state().items.length, 1);
  assert.equal(cal.events.filter(e => e.cal === 'default').length, 1);
});

test('clearing Outpost leaves events from the person’s own calendar', () => {
  const { cal, sync } = setup();
  cal.put({ cal: 'default', title: 'Flight', date: T }); add('Pack'); sync();
  core.reset(); sync(); sync();
  assert.deepEqual(cal.events.map(e => e.title), ['Flight']);
  assert.equal(state().items.length, 0);
});

test('two devices that both sync agree and stop writing', () => {
  const { cal, sync } = setup();
  add('A'); cal.put({ cal: 'default', title: 'B', date: T }); sync();
  const one = core.dump(), second = cal.device();
  core.load(one); second(); core.mergeRemote(one);
  assert.equal(core.matches(one), true);
});
