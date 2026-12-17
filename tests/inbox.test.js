import test from 'node:test';
import assert from 'node:assert/strict';
import { visible } from '../js/inbox.js';

test('cleared, archived and locally cleared emails are hidden', () => {
  const doc = {
    items: [{ key: 'a_1' }, { key: 'a_2' }, { key: 'a_3' }, { key: 'b_4' }],
    bulk: { keys: ['a_9', 'b_8'] },
    cleared: { a_1: 't' }, archived: { a_9: 't' },
  };
  const v = visible(doc, { a_3: 't' });
  assert.deepEqual(v.items.map(i => i.key), ['a_2', 'b_4']);
  assert.deepEqual(v.bulkKeys, ['b_8']);
});

test('an empty doc shows nothing', () => {
  assert.deepEqual(visible({}), { items: [], bulkKeys: [] });
});
