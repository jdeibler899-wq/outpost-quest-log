import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLinks, labelFor, cleanUrl, linkButtons, linksText } from '../js/links.js';

test('labels come from the host', () => {
  assert.equal(labelFor('https://claude.ai/chat/1'), 'Claude');
  assert.equal(labelFor('https://www.notion.so/x'), 'Notion');
  assert.equal(labelFor('https://example.org/a'), 'Example');
});
test('parseLinks takes urls and Label | url lines, drops junk', () => {
  const l = parseLinks('claude.ai/new\nPlan | https://www.notion.so/p\njavascript:alert(1)\nnot a link\nclaude.ai/new');
  assert.deepEqual(l.map(x => x.label), ['Claude', 'Plan']);
  assert.equal(l[0].url, 'https://claude.ai/new');
  assert.equal(parseLinks(linksText(l)).length, 2);
});
test('only http(s)', () => { assert.equal(cleanUrl('ftp://x.com'), null); assert.equal(cleanUrl('javascript:1'), null); });
test('buttons escape and open in a new tab', () => {
  const h = linkButtons([{ label: '<b>', url: 'https://a.com/?q="x"' }]);
  assert.ok(!h.includes('<b>')); assert.ok(h.includes('noopener'));
});
