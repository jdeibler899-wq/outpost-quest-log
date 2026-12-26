import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { viewDays, step, viewTitle, hourRange, lanes } from '../js/planner.js';
import { newState, habitCheck, areaName } from '../js/game.js';

const ev = (time, dur, type = 'event') => ({ time, dur, type });

test('each view shows its days', () => {
  assert.deepEqual(viewDays('day', '2026-12-26'), ['2026-12-26']);
  assert.deepEqual(viewDays('3day', '2026-12-30'), ['2026-12-30', '2026-12-31', '2027-01-01']);
  const w = viewDays('week', '2026-12-26');
  assert.equal(w[0], '2026-12-26'); assert.equal(w.at(-1), '2027-01-01'); assert.equal(w.length, 7);
  const m = viewDays('month', '2026-12-26');
  assert.equal(m[0], '2026-11-30'); assert.equal(m.at(-1), '2027-01-03'); assert.equal(m.length % 7, 0);
});

test('stepping moves by the size of the view', () => {
  assert.equal(step('day', '2026-12-31', 1), '2027-01-01');
  assert.equal(step('3day', '2026-12-26', -1), '2026-12-23');
  assert.equal(step('week', '2026-12-26', 1), '2027-01-02');
  assert.equal(step('month', '2026-12-31', -1), '2026-11-01');
  assert.equal(step('month', '2026-12-31', 1), '2027-01-01');
});

test('titles name the days on screen', () => {
  assert.equal(viewTitle('day', '2026-12-26'), 'Saturday, December 26');
  assert.equal(viewTitle('week', '2026-12-26'), 'Dec 26 to Jan 1');
  assert.equal(viewTitle('3day', '2026-12-30'), 'Dec 30 to Jan 1');
  assert.equal(viewTitle('month', '2026-12-26'), 'December 2026');
});

test('the hour range stretches for early and late items but not past midnight', () => {
  assert.deepEqual(hourRange([]), [7, 21]);
  assert.deepEqual(hourRange([ev('05:30'), ev('23:30', 90)]), [5, 24]);
  assert.deepEqual(hourRange([], [23 * 60 + 10]), [7, 24]);
});

test('overlapping items share the width and later ones get it all back', () => {
  const r = lanes([ev('09:00', 60), ev('09:30', 60), ev('10:00', 30), ev('12:00', 60)]);
  assert.deepEqual(r.map(b => [b.lane, b.lanes]), [[0, 2], [1, 2], [0, 2], [0, 1]]);
});

test('very short items still keep apart', () => {
  const r = lanes([ev('09:00', 5), ev('09:10', 5)]);
  assert.deepEqual(r.map(b => b.lane), [0, 1]);
});

test('a habit can be ticked for an earlier day and unticked again', () => {
  const s = newState(new Date(2026, 11, 26, 12)), at = new Date(2026, 11, 26, 12);
  s.habits.push({ id: 'h', name: 'Run', perk: 'Iron Will', days: [], earned: null });
  const xp = s.stats.xp;
  habitCheck(s, 'h', at, '2026-12-24');
  assert.deepEqual(s.habits[0].days, ['2026-12-24']);
  assert.equal(s.stats.xp, xp + 10);
  habitCheck(s, 'h', at, '2026-12-27');               // not yet
  assert.equal(s.habits[0].days.length, 1);
  habitCheck(s, 'h', at, '2026-12-24');
  assert.deepEqual(s.habits[0].days, []);
  assert.equal(s.stats.xp, xp);
});

test('areas keep a name you chose and show a plain one otherwise', () => {
  assert.equal(areaName({ id: 'work', name: 'The Works', label: 'Work' }), 'Work');
  assert.equal(areaName({ id: 'work', name: 'School', label: 'Work' }), 'School');
});

test('every file the offline cache lists exists, and the page loads no others', () => {
  const root = new URL('../', import.meta.url);
  const files = [...readFileSync(new URL('sw.js', root), 'utf8').match(/const FILES = \[(.*?)\]/s)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  for (const f of files) assert.ok(existsSync(new URL(f, root)), f);
  const page = readFileSync(new URL('index.html', root), 'utf8');
  for (const [, f] of page.matchAll(/(?:href|src)="((?:css|js)\/[^"]+)"/g)) assert.ok(files.includes(f), f);
});
