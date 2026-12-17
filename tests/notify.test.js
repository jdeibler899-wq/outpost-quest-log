import test from 'node:test';
import assert from 'node:assert/strict';
import { alertsBetween } from '../js/notify.js';
import { newState, itemsOn } from '../js/game.js';

test('alerts: default lead, per-task lead, none, done, repeats, off', () => {
  const s = newState();
  s.settings.notify = { on: true, lead: 10 };
  const mk = (id, extra) => ({ id, title: id, type: 'side', region: 'self', date: '2026-12-17', time: '15:00', created: 1, updated: 1, ...extra });
  s.items = [
    mk('a'),
    mk('b', { alert: 60 }),
    mk('c', { alert: 'none' }),
    mk('d', { done: true }),
    mk('e', { time: null }),
    mk('f', { date: '2026-12-01', time: '09:00', repeat: { freq: 'day', every: 1 }, hits: {} }),
  ];
  const from = new Date(2026, 11, 17, 8, 0).getTime(), to = new Date(2026, 11, 17, 23, 0).getTime();
  const got = alertsBetween(s, itemsOn, from, to);
  const byId = Object.fromEntries(got.map(a => [a.it.id, a]));
  assert.deepEqual(Object.keys(byId).sort(), ['a', 'b', 'f']);
  assert.equal(new Date(byId.a.fire).getHours() * 60 + new Date(byId.a.fire).getMinutes(), 14 * 60 + 50);
  assert.equal(new Date(byId.b.fire).getHours(), 14);
  assert.equal(byId.f.day, '2026-12-17');
  s.settings.notify.on = false;
  assert.equal(alertsBetween(s, itemsOn, from, to).length, 0);
});
