import test from 'node:test';
import assert from 'node:assert/strict';
import { buildView, check, applyChange } from '../js/claude.js';
import { newState, complete } from '../js/game.js';

const NOW = new Date(2026, 11, 17, 12);
const DAY = '2026-12-17';
function base() {
  const s = newState(NOW);
  s.settings.claudeKey = 'x'.repeat(43);
  s.settings.inboxKey = 'y'.repeat(40);
  s.items.push(
    { id: 'a', title: 'Grade essays', type: 'main', region: 'work', date: DAY, time: '15:00', notes: '', done: false, place: 'School', geo: { lat: 1, lon: 2 } },
    { id: 'b', title: 'Old thing', type: 'side', region: 'home', date: '2026-10-01', done: true, doneDay: '2026-10-01' },
    { id: 'r', title: 'Walk', type: 'side', region: 'health', date: '2026-12-01', repeat: { freq: 'day', every: 1 }, hits: { '2026-12-16': { at: 1, r: {} } } },
  );
  return s;
}

test('the view leaves out keys, pins and old finished items', () => {
  const v = buildView(base(), DAY, NOW.getTime());
  const text = JSON.stringify(v);
  assert.ok(!text.includes('xxxx') && !text.includes('yyyy'), 'no keys');
  assert.ok(!text.includes('"lat"'), 'no map pins');
  assert.deepEqual(v.items.map(i => i.id), ['a', 'r']);
  assert.equal(v.items[0].place, 'School');
  assert.equal(v.items[1].today, false);
  assert.deepEqual(v.items[1].doneDays, ['2026-12-16']);
});

test('requests are checked before anything changes', () => {
  const s = base();
  assert.equal(check(s, { id: 'op12345', op: 'delete', itemId: 'a' }).ok, false);
  assert.match(check(s, { id: 'op12345', op: 'add', item: { title: 'X', stats: 1 } }).msg, /can't set stats/);
  assert.match(check(s, { id: 'op12345', op: 'add', item: { title: 'X', region: 'mars' } }).msg, /region/);
  assert.match(check(s, { id: 'op12345', op: 'add', item: { title: 'X', time: '7pm' } }).msg, /HH:MM/);
  assert.match(check(s, { id: 'op12345', op: 'update', itemId: 'zz', set: { title: 'X' } }).msg, /no quest/);
  assert.match(check(s, { id: 'op12345', op: 'done', itemId: 'b' }).msg, /already done/);
  assert.equal(check(s, { id: 'bad id!', op: 'add', item: { title: 'X' } }).ok, false);
});

test('add, update and done go through the game rules', () => {
  const s = base();
  const add = check(s, { id: 'op12345', op: 'add', item: { title: 'Call mom', type: 'side', region: 'people', date: DAY, time: '18:00' } });
  assert.ok(add.ok);
  assert.match(applyChange(s, add.change, complete, DAY, NOW), /added/);
  const it = s.items.find(i => i.id === 'c-op12345');
  assert.equal(it.by, 'claude');
  assert.equal(check(s, { id: 'op12345', op: 'add', item: { title: 'Call mom' } }).ok, false, 'same request twice adds once');

  const up = check(s, { id: 'op22222', op: 'update', itemId: 'a', set: { time: '16:00', place: 'Library' } });
  applyChange(s, up.change, complete, DAY, NOW);
  const a = s.items.find(i => i.id === 'a');
  assert.equal(a.time, '16:00');
  assert.equal(a.place, 'Library');
  assert.equal(a.geo, undefined, 'old pin dropped with the old place');

  const xp = s.stats.xp;
  applyChange(s, check(s, { id: 'op33333', op: 'done', itemId: 'a' }).change, complete, DAY, NOW);
  assert.equal(a.done, true);
  assert.ok(s.stats.xp > xp);

  // ticking a repeat twice must not untick it
  const r = check(s, { id: 'op44444', op: 'done', itemId: 'r' }).change;
  assert.match(applyChange(s, r, complete, DAY, NOW), /ticked/);
  assert.equal(applyChange(s, r, complete, DAY, NOW), null);
  assert.ok(s.items.find(i => i.id === 'r').hits[DAY]);
});

test('links can be set, validated and cleared', () => {
  const s = { settings: { regions: [{ id: 'work' }] }, items: [{ id: 'a', title: 'x', type: 'main', region: 'work', done: false }] };
  const bad = check(s, { id: 'op33333', op: 'update', itemId: 'a', set: { links: [{ label: 'x', url: 'javascript:1' }] } });
  assert.equal(bad.ok, false);
  const ok = check(s, { id: 'op44444', op: 'update', itemId: 'a', set: { links: [{ url: 'claude.ai/new' }] } });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.change.set.links, [{ label: 'Claude', url: 'https://claude.ai/new' }]);
});
