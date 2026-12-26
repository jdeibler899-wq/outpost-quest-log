import test from 'node:test';
import assert from 'node:assert/strict';
import * as lists from '../js/lists.js';
import { newState, comingUp } from '../js/game.js';
import { stamp, merge } from '../js/sync.js';

const copy = s => JSON.parse(JSON.stringify(s));
const save = (s, prev, at) => stamp(prev, s, at);

test('items split on commas and lines, and checked ones drop to the end', () => {
  const s = newState(), l = lists.addList(s, ' Groceries ');
  assert.equal(l.name, 'Groceries');
  assert.equal(lists.addList(s, '  '), null);
  assert.equal(lists.addEntries(s, l.id, 'milk, eggs\nbread, 1,000 napkins'), 4);
  lists.toggleEntry(s, lists.entries(s, l.id)[0].id);
  assert.deepEqual(lists.entries(s, l.id).map(i => i.text), ['eggs', 'bread', '1,000 napkins', 'milk']);
  assert.equal(lists.openText(s, l.id), 'eggs\nbread\n1,000 napkins');
  lists.clearChecked(s, l.id);
  assert.equal(lists.entries(s, l.id).length, 3);
  lists.deleteList(s, l.id);
  assert.equal(s.listItems.length, 0);
});

test('two devices keep both lists of changes, and deletions stick', () => {
  const base = newState(), l = lists.addList(base, 'Groceries');
  lists.addEntries(base, l.id, 'milk');
  save(base, null, 1000);
  const a = copy(base), b = copy(base);
  lists.addEntries(a, l.id, 'eggs'); save(a, base, 2000);
  lists.removeEntry(b, b.listItems[0].id); lists.addList(b, 'Hardware'); save(b, base, 3000);
  const m = merge(a, b);
  assert.deepEqual(m.listItems.map(i => i.text), ['eggs']);
  assert.deepEqual(m.lists.map(x => x.name).sort(), ['Groceries', 'Hardware']);
});

test('a copy from before lists existed does not erase them', () => {
  const s = newState(); lists.addList(s, 'Groceries'); save(s, null, 1000);
  const old = newState(); delete old.lists; delete old.listItems; old.savedAt = 5000;
  old.items.push({ id: 'x', title: 'Old', type: 'side', updated: 5000 });
  assert.equal(merge(s, old).lists.length, 1);
});

test('coming up shows later days, with a repeating quest only once', () => {
  const s = newState(), day = '2026-12-26';
  const put = (title, date, extra = {}) => s.items.push({ id: title, title, type: 'side', date, done: false, ...extra });
  put('today', day); put('later', '2027-02-01'); put('soon', '2026-12-28', { time: '09:00' }); put('done', '2026-12-28', { done: true });
  put('gym', '2026-12-01', { repeat: { freq: 'day', every: 1 }, hits: { '2026-12-27': {} } });
  assert.deepEqual(comingUp(s, day).map(d => [d.day, d.items.map(i => i.title)]), [['2026-12-28', ['soon', 'gym']], ['2027-02-01', ['later']]]);
});
