import test from 'node:test';
import assert from 'node:assert/strict';
import { sortInput } from '../js/parser.js';
import { newState, complete, rollover, missCost, levelInfo, habitCheck, fortify } from '../js/game.js';
import { gameDay } from '../js/dates.js';
import { toICS, fromICS } from '../js/ics.js';

const THU = new Date(2026, 11, 17, 10, 0); // Thu 17 Dec 2026, 10 AM

test('sorts the mockup example into four items', () => {
  const r = sortInput('dentist thurs 3pm, call mom sunday morning, send Q4 report to Dana by fri 5, maybe look at new standing desk', THU);
  assert.equal(r.length, 4);
  assert.deepEqual([r[0].title, r[0].type, r[0].date, r[0].time, r[0].region], ['Dentist', 'event', '2026-12-17', '15:00', 'health']);
  assert.deepEqual([r[1].title, r[1].type, r[1].date, r[1].time], ['Call mom', 'reminder', '2026-12-20', '09:00']);
  assert.ok(r[1].flags.length, 'call mom gets a guessed-time flag');
  assert.deepEqual([r[2].title, r[2].type, r[2].date, r[2].time, r[2].region], ['Send Q4 report to Dana', 'main', '2026-12-18', '17:00', 'work']);
  assert.deepEqual([r[3].type, r[3].date], ['side', null]);
});

test('dates and times', () => {
  const one = s => sortInput(s, THU)[0];
  assert.equal(one('pay rent tomorrow').date, '2026-12-18');
  assert.equal(one('meeting 12/22 at 2:30pm').time, '14:30');
  assert.equal(one('meeting 12/22 at 2:30pm').date, '2026-12-22');
  assert.equal(one('lunch with sam jan 5 at noon').date, '2027-01-05');
  assert.equal(one('lunch with sam jan 5 at noon').time, '12:00');
  assert.equal(one('gym next thursday 6am').date, '2026-12-24');
  assert.equal(one('flight 7/1 at 18:45').time, '18:45');
  assert.equal(one('random words here').type, 'review');
});

test('day ends at 4 AM', () => {
  assert.equal(gameDay(new Date(2026, 11, 18, 3, 59), 4), '2026-12-17');
  assert.equal(gameDay(new Date(2026, 11, 18, 4, 0), 4), '2026-12-18');
});

test('completing a main quest pays out and undo reverses it', () => {
  const s = newState(THU);
  s.items.push({ id: 'a', title: 'Report', type: 'main', region: 'work', date: '2026-12-17', time: '17:00', done: false });
  complete(s, 'a', THU);
  assert.equal(s.stats.xp, 40); assert.equal(s.stats.scrip, 25); assert.equal(s.stats.happiness, 72);
  complete(s, 'a', THU);
  assert.equal(s.stats.xp, 0); assert.equal(s.stats.happiness, 70);
});

test('missed main quests cost more on each day in a row, then a raid', () => {
  const s = newState(THU);
  s.lastDay = '2026-12-17';
  for (const [i, d] of ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'].entries())
    s.items.push({ id: 'm' + i, title: 'Q' + i, type: 'main', region: 'work', date: d, time: '17:00', done: false });
  rollover(s, new Date(2026, 11, 18, 5));
  assert.equal(s.stats.happiness, 70 - missCost(0));
  assert.equal(s.stats.threat, 20);
  assert.equal(s.history['2026-12-17'], 65);
  rollover(s, new Date(2026, 11, 22, 5)); // four more days, one miss each
  assert.equal(s.stats.threat, 0, '5 misses reach 100 threat and a raid resets it');
  assert.ok(s.log.some(l => l.kind === 'raid'));
  assert.equal(s.stats.missStreak, 5);
});

test('late completion pays half; levels; perks; fortify', () => {
  const s = newState(THU);
  s.items.push({ id: 'x', title: 'Late', type: 'main', date: '2026-12-16', time: '17:00', done: false, penalized: '2026-12-16' });
  complete(s, 'x', THU);
  assert.equal(s.stats.xp, 20);
  assert.deepEqual(levelInfo(250), { level: 2, into: 150, need: 200, pct: 75 });
  s.habits.push({ id: 'h', name: 'Run', perk: 'Iron Will', days: Array.from({ length: 20 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`), earned: null });
  habitCheck(s, 'h', THU);
  assert.equal(s.habits[0].earned, '2026-12-17');
  s.stats.scrip = 60; s.stats.threat = 30;
  assert.ok(fortify(s, THU));
  assert.equal(s.stats.threat, 10); assert.equal(s.stats.scrip, 10);
});

test('ics round trip', () => {
  const items = [{ id: '1', title: 'Dentist, checkup', type: 'event', region: 'health', date: '2026-12-24', time: '15:00' },
                 { id: '2', title: 'Holiday', type: 'reminder', region: 'home', date: '2026-12-25', time: null }];
  const back = fromICS(toICS(items, [{ id: 'health', name: 'Med Bay' }]));
  assert.equal(back.length, 2);
  assert.deepEqual([back[0].title, back[0].date, back[0].time], ['Dentist, checkup', '2026-12-24', '15:00']);
  assert.deepEqual([back[1].date, back[1].time], ['2026-12-25', null]);
});

test('bare numbers next to date words become times', () => {
  const one = s => sortInput(s, THU)[0];
  let r = one('dinner with sam today 7');
  assert.deepEqual([r.title, r.date, r.time], ['Dinner with sam', '2026-12-17', '19:00']);
  r = one('call mom tomorrow 7:30');
  assert.deepEqual([r.title, r.date, r.time], ['Call mom', '2026-12-18', '19:30']);
  r = one('gym 7 tomorrow');
  assert.deepEqual([r.title, r.time], ['Gym', '19:00']);
  r = one('movie tonight 9');
  assert.deepEqual([r.date, r.time], ['2026-12-17', '21:00']);
  r = one('standup tomorrow 9');
  assert.equal(r.time, '09:00');
  r = one('send report by fri 5');
  assert.deepEqual([r.title, r.time], ['Send report', '17:00']);
  r = one('trip in 3 days');
  assert.equal(r.date, '2026-12-20');
});

test('places become their own field; teaching and grading file under work', async () => {
  const { parseChunk } = await import('../js/parser.js');
  const now = new Date(2026, 11, 17, 14);
  const a = parseChunk('dinner with Sam at Olive Garden 7', now);
  assert.equal(a.title, 'Dinner with Sam'); assert.equal(a.place, 'Olive Garden'); assert.equal(a.time, '19:00');
  assert.equal(parseChunk('meeting at 3pm', now).place, null);
  assert.equal(parseChunk('call mom at 5', now).place, null);
  assert.equal(parseChunk('grade essays tomorrow', now).region, 'work');
  assert.equal(parseChunk('teach period 3 lesson on monday', now).region, 'work');
});

import { isOverdue as _isOverdue, reschedule as _reschedule } from '../js/game.js';
test('missed tasks stay overdue until done or moved, events drop off', () => {
  const day = '2026-12-18';
  assert.equal(_isOverdue({ type: 'side', date: '2026-12-17' }, day), true);
  assert.equal(_isOverdue({ type: 'reminder', date: '2026-12-10' }, day), true);
  assert.equal(_isOverdue({ type: 'main', date: '2026-12-17' }, day), true);
  assert.equal(_isOverdue({ type: 'event', date: '2026-12-17' }, day), false);
  assert.equal(_isOverdue({ type: 'side', date: '2026-12-17', done: true }, day), false);
  assert.equal(_isOverdue({ type: 'side' }, day), false);
  assert.equal(_isOverdue({ type: 'main', date: day }, day), false);
});
test('reschedule moves the day, keeps or sets the time, and forgives the miss', () => {
  const it = { type: 'main', date: '2026-12-16', time: '09:00', penalized: '2026-12-16' };
  _reschedule(it, '2026-12-19', undefined, '2026-12-18');
  assert.equal(it.date, '2026-12-19'); assert.equal(it.time, '09:00'); assert.equal(it.penalized, null);
  _reschedule(it, undefined, '15:30', '2026-12-18');
  assert.equal(it.time, '15:30');
});
