import test from 'node:test';
import assert from 'node:assert/strict';
import { stamp, merge } from '../js/sync.js';
import { newState } from '../js/game.js';

const clone = s => JSON.parse(JSON.stringify(s));
const item = (id, title) => ({ id, title, type: 'main', region: 'work', date: '2026-12-18', time: '17:00', done: false });

test('edits on two devices merge record by record', () => {
  const base = newState(new Date(2026, 11, 17, 10));
  base.items.push(item('a', 'Report'), item('b', 'Bill'), item('c', 'Call'));
  stamp(null, base, 1000);

  const phone = clone(base), laptop = clone(base);
  phone.items.find(i => i.id === 'a').done = true;        // phone finishes a
  phone.log.push({ day: '2026-12-17', kind: 'main', xp: 40, scrip: 25, happy: 2, threat: -5, text: 'Report' });
  stamp(base, phone, 2000);

  laptop.items.find(i => i.id === 'b').title = 'Pay bill'; // laptop renames b
  laptop.items = laptop.items.filter(i => i.id !== 'c');   // and deletes c
  laptop.items.push(item('d', 'New'));                     // and adds d
  stamp(base, laptop, 3000);

  for (const m of [merge(phone, laptop), merge(laptop, phone)]) {
    const ids = m.items.map(i => i.id).sort();
    assert.deepEqual(ids, ['a', 'b', 'd']);
    assert.equal(m.items.find(i => i.id === 'a').done, true);
    assert.equal(m.items.find(i => i.id === 'b').title, 'Pay bill');
    assert.equal(m.log.length, 1);
    assert.equal(m.savedAt, 3000);
  }
});

test('the newer edit of the same item wins and merging twice changes nothing', () => {
  const base = newState(); base.items.push(item('a', 'Old')); stamp(null, base, 1000);
  const x = clone(base), y = clone(base);
  x.items[0].title = 'From x'; stamp(base, x, 2000);
  y.items[0].title = 'From y'; stamp(base, y, 2500);
  const m = merge(x, y);
  assert.equal(m.items[0].title, 'From y');
  assert.deepEqual(merge(m, m), m);
  assert.deepEqual(merge(m, y).items, m.items);
});
