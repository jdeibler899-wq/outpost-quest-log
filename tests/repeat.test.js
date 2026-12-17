import test from 'node:test';
import assert from 'node:assert/strict';
import { occursOn, describe, track, nextOn, cleanRule, toRRule } from '../js/repeat.js';
import { parseChunk } from '../js/parser.js';
import { newState, complete, rollover, itemsOn } from '../js/game.js';

// 2026-12-17 is a Thursday
const NOW = new Date(2026, 11, 17, 14, 0);

test('daily, every 3 days, weekly days, every other week, monthly, yearly', () => {
  assert.ok(occursOn({ freq: 'day', every: 1 }, '2026-12-01', '2026-12-17'));
  assert.ok(!occursOn({ freq: 'day', every: 1 }, '2026-12-18', '2026-12-17'));
  assert.ok(occursOn({ freq: 'day', every: 3 }, '2026-12-01', '2026-12-04'));
  assert.ok(!occursOn({ freq: 'day', every: 3 }, '2026-12-01', '2026-12-05'));
  const mwf = { freq: 'week', every: 1, days: [1, 3, 5] };
  assert.ok(occursOn(mwf, '2026-12-01', '2026-12-16'));  // Wed
  assert.ok(!occursOn(mwf, '2026-12-01', '2026-12-17')); // Thu
  const eow = { freq: 'week', every: 2, days: [2] };     // every other Tuesday from Tue 1 Dec
  assert.ok(occursOn(eow, '2026-12-01', '2026-12-15'));
  assert.ok(!occursOn(eow, '2026-12-01', '2026-12-08'));
  assert.ok(occursOn({ freq: 'month', every: 1 }, '2026-01-31', '2026-02-28')); // clamps to month end
  assert.ok(occursOn({ freq: 'year', every: 1 }, '2025-12-17', '2026-12-17'));
  assert.ok(!occursOn({ freq: 'day', every: 1, end: '2026-12-10' }, '2026-12-01', '2026-12-11'));
});

test('describe reads like a person wrote it', () => {
  assert.equal(describe({ freq: 'week', every: 1, days: [1, 2, 3, 4, 5] }, '2026-12-14'), 'Weekdays');
  assert.equal(describe({ freq: 'week', every: 2, days: [1, 4] }, '2026-12-14'), 'Every other week on Mon, Thu');
  assert.equal(describe({ freq: 'day', every: 3 }, '2026-12-14'), 'Every 3 days');
  assert.equal(describe({ freq: 'month', every: 1 }, '2026-12-15'), 'Monthly on the 15th');
  assert.equal(toRRule({ freq: 'week', every: 2, days: [1, 4], end: null }), 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH');
});

test('parser picks up repeat phrases and strips them from the title', () => {
  const cases = [
    ['gym every mon wed fri 6am', 'Gym', { freq: 'week', every: 1, days: [1, 3, 5] }, '06:00'],
    ['take out trash every other week on tuesday', 'Take out trash', { freq: 'week', every: 2, days: [2] }, null],
    ['water plants every 3 days', 'Water plants', { freq: 'day', every: 3 }, null],
    ['read 20 min daily', 'Read 20 min', { freq: 'day', every: 1 }, null],
    ['standup weekdays 9', 'Standup', { freq: 'week', every: 1, days: [1, 2, 3, 4, 5] }, '09:00'],
    ['pay rent monthly', 'Pay rent', { freq: 'month', every: 1 }, null],
    ['call grandma sundays', 'Call grandma', { freq: 'week', every: 1, days: [0] }, null],
  ];
  for (const [txt, title, rule, time] of cases) {
    const p = parseChunk(txt, NOW);
    assert.equal(p.title, title, txt);
    for (const k of Object.keys(rule)) assert.deepEqual(p.repeat[k], rule[k], `${txt} ${k}`);
    if (time) assert.equal(p.time, time, txt);
    assert.ok(occursOn(p.repeat, p.date, p.date), `${txt} starts on an occurrence`);
  }
  assert.equal(parseChunk('call grandma sunday', NOW).repeat, null);
});

test('recurring quests: tick per day, misses cost, streaks tracked', () => {
  const s = newState(new Date(2026, 11, 10, 12));
  s.items.push({ id: 'g', title: 'Gym', type: 'main', region: 'health', date: '2026-12-10', time: '07:00', repeat: cleanRule({ freq: 'day', every: 1 }), hits: {} });
  // done on the 10th and 11th
  complete(s, 'g', new Date(2026, 11, 10, 12));
  rollover(s, new Date(2026, 11, 11, 12));
  complete(s, 'g', new Date(2026, 11, 11, 12));
  const before = s.stats.happiness;
  rollover(s, new Date(2026, 11, 13, 12)); // 11th done, 12th missed
  assert.ok(s.stats.happiness < before, 'missed day costs happiness');
  assert.equal(Object.keys(s.items[0].hits).length, 2);
  const t = track(s.items[0], '2026-12-13');
  assert.equal(t.streak, 0); assert.equal(t.best, 2); assert.equal(t.done, 2); assert.equal(t.due, 3);
  // today is listed, and ticking it twice undoes it
  const on = itemsOn(s, '2026-12-13');
  assert.equal(on.length, 1); assert.equal(on[0].done, false);
  complete(s, 'g', new Date(2026, 11, 13, 12));
  assert.equal(itemsOn(s, '2026-12-13')[0].done, true);
  assert.equal(track(s.items[0], '2026-12-13').streak, 1);
  complete(s, 'g', new Date(2026, 11, 13, 12));
  assert.equal(itemsOn(s, '2026-12-13')[0].done, false);
  // future days can't be ticked
  assert.equal(complete(s, 'g', new Date(2026, 11, 13, 12), '2026-12-14'), null);
  assert.equal(nextOn({ freq: 'week', every: 1, days: [1] }, '2026-12-17', '2026-12-17'), '2026-12-21');
});
