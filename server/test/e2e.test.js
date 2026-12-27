// The whole connector, run in Cloudflare's local runtime with a pretend GitHub:
// connecting the app, Claude signing in, and a change going there and back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { build } from 'esbuild';
import { Miniflare, Response as MfResponse } from 'miniflare';

const HOST = 'https://outpost.example.test', OWNER = 42;
let mf, signedInAs = OWNER;

before(async () => {
  const { outputFiles } = await build({ entryPoints: ['src/index.js'], bundle: true, format: 'esm', external: ['cloudflare:workers'], write: false });
  mf = new Miniflare({
    modules: true, script: outputFiles[0].text,
    compatibilityDate: '2026-08-01', compatibilityFlags: ['global_fetch_strictly_public'],
    kvNamespaces: ['OAUTH_KV'],
    durableObjects: { STORE: { className: 'Store', useSQLite: true } },
    bindings: { GITHUB_CLIENT_ID: 'gh-id', GITHUB_CLIENT_SECRET: 'gh-secret', OWNER_GITHUB_ID: String(OWNER) },
    outboundService: request => {
      const url = new URL(request.url);
      if (url.href === 'https://github.com/login/oauth/access_token') return MfResponse.json({ access_token: 'gh-token' });
      if (url.href === 'https://api.github.com/user') return MfResponse.json({ id: signedInAs });
      return new MfResponse('no', { status: 404 });
    },
  });
});
after(() => mf?.dispose());

const call = (path, init = {}) => mf.dispatchFetch(path.startsWith('http') ? path : HOST + path, { redirect: 'manual', ...init });
const post = (path, body, headers = {}) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const form = (path, data, cookie) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie || '' }, body: new URLSearchParams(data).toString() });
const cookies = res => res.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
const hash = s => createHash('sha256').update(s).digest('base64url');

async function pair() {
  const verifier = randomBytes(32).toString('base64url');
  const start = await form(`/pair?challenge=${hash(verifier)}`, {});
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const back = await call(`/callback/pair?code=x&state=${state}`, { headers: { Cookie: cookies(start) } });
  if (back.status !== 302) return { status: back.status };
  const code = new URL(back.headers.get('location')).searchParams.get('code');
  return { verifier, code, status: 302 };
}

async function claudeToken(redirect = 'https://claude.ai/api/mcp/auth_callback') {
  const client = await (await post('/register', { client_name: 'Claude', redirect_uris: [redirect], token_endpoint_auth_method: 'none' })).json();
  const verifier = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, state: 's1', scope: 'outpost offline_access', code_challenge: hash(verifier), code_challenge_method: 'S256', resource: `${HOST}/mcp` });
  const consent = await call(`/authorize?${query}`);
  if (consent.status !== 200) return { status: consent.status };
  const handle = /name="handle" value="([^"]+)"/.exec(await consent.text())[1];
  const approved = await form(`/authorize?${query}`, { handle, decision: 'approve' }, cookies(consent));
  const state = new URL(approved.headers.get('location')).searchParams.get('state');
  const back = await call(`/callback?code=x&state=${state}`, { headers: { Cookie: cookies(approved) } });
  const to = new URL(back.headers.get('location'));
  if (!to.searchParams.get('code')) return { error: to.searchParams.get('error') };
  const res = await call('/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: to.searchParams.get('code'), client_id: client.client_id, redirect_uri: redirect, code_verifier: verifier, resource: `${HOST}/mcp` }).toString() });
  return res.json();
}

let token, rpcId = 0;
const rpc = (method, params, auth = token) => post('/mcp', { jsonrpc: '2.0', id: ++rpcId, method, params }, auth ? { Authorization: `Bearer ${auth}` } : {});
async function tool(name, args) {
  const { result } = await (await rpc('tools/call', { name, arguments: args })).json();
  const text = result.content[0].text;
  return result.isError ? { error: text } : JSON.parse(text);
}

const snapshot = { today: '2026-12-27', quests: [{ id: 'q1', title: 'Made-up quest', type: 'side', date: null, time: null, done: false, notes: '' }], lists: [{ id: 'l1', name: 'Groceries', items: [] }] };
const sync = (key, body) => post('/app/sync', { v: 1, device: 'phone', ...body }, { Authorization: `Bearer ${key}` });

test('a request without sign-in is refused', async () => {
  const res = await rpc('tools/call', { name: 'outpost_read' }, null);
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate'), /resource_metadata=/);
  assert.equal((await rpc('tools/list', {}, 'made-up-token')).status, 401);
  assert.equal((await post('/app/sync', { device: 'x' })).status, 401);
  assert.equal((await post('/app/sync', { device: 'x' }, { Authorization: `Bearer ${'a'.repeat(43)}` })).status, 401);
  assert.equal((await post('/app/unlink', {})).status, 401);
});

test('another GitHub account can’t get in', async () => {
  signedInAs = 7;
  assert.equal((await claudeToken()).error, 'access_denied');
  assert.equal((await pair()).status, 403);
  signedInAs = OWNER;
});

test('only Claude can ask for access', async () => {
  assert.equal((await claudeToken('https://evil.example.com/cb')).status, 403);
});

test('a code needs the app’s own secret, and works once', async () => {
  const { code, verifier } = await pair();
  assert.equal((await post('/pair/token', { code, verifier: 'wrong' })).status, 401);
  assert.equal((await post('/pair/token', { code, verifier })).status, 401);
});

test('a change goes from Claude to the app and back', async () => {
  const signedIn = await claudeToken();
  token = signedIn.access_token;
  assert.ok(token && signedIn.refresh_token);
  assert.match((await tool('outpost_change', { ops: [{ op: 'add', title: 'Too soon' }] })).error, /isn’t connected/);

  const { code, verifier } = await pair();
  const { key } = await (await post('/pair/token', { code, verifier })).json();
  assert.deepEqual(await (await sync(key, { savedAt: 10, snapshot })).json(), { changes: [] });
  assert.equal((await tool('outpost_read')).outpost.quests[0].title, 'Made-up quest');

  assert.match((await tool('outpost_change', { ops: [{ op: 'add', title: 'Fine' }, { op: 'remove', id: 'q1' }] })).error, /change 2: unknown op/);
  assert.match((await tool('outpost_change', { ops: [{ op: 'add', title: 'x', date: '2026-02-30' }] })).error, /real day/);
  assert.equal((await tool('outpost_read')).waiting.length, 0);

  const added = await tool('outpost_change', { ops: [{ op: 'add', title: 'Buy a made-up thing', date: '2026-12-28' }, { op: 'addItems', list: 'groceries', items: ['milk'] }] });
  assert.match(added.ids[0], /^c-.+-0$/);
  await tool('outpost_change', { ops: [{ op: 'done', id: added.ids[0] }] });   // usable before the app has it

  const first = await (await sync(key, { savedAt: 10, snapshot })).json();
  assert.equal(first.changes.length, 2);
  assert.equal(typeof first.changes[0].at, 'number');
  assert.deepEqual((await (await sync(key, { savedAt: 10, snapshot })).json()).changes, [], 'handed out once');
  const other = await (await post('/app/sync', { device: 'mac', savedAt: 10, snapshot }, { Authorization: `Bearer ${key}` })).json();
  assert.deepEqual(other.changes, [], 'held while the first device has them');

  const after = { ...snapshot, quests: [...snapshot.quests, { id: added.ids[0], title: 'Buy a made-up thing', done: true }] };
  const results = [{ id: first.changes[0].id, results: [{ ok: true }, { ok: false, error: 'no list with that name' }] }, { id: first.changes[1].id, results: [{ ok: true }] }];
  assert.deepEqual(await (await sync(key, { savedAt: 20, snapshot: after, results })).json(), { changes: [] });
  let seen = await tool('outpost_read');
  assert.equal(seen.waiting.length, 0);
  assert.equal(seen.failed[0].failed[0].op.op, 'addItems');
  assert.equal(seen.outpost.quests.length, 2);

  await sync(key, { savedAt: 15, snapshot });
  assert.equal((await tool('outpost_read')).outpost.quests.length, 2, 'an older copy doesn’t replace a newer one');

  const second = await pair();
  const { key: macKey } = await (await post('/pair/token', { code: second.code, verifier: second.verifier })).json();
  await tool('outpost_change', { ops: [{ op: 'suggest', title: 'Made-up suggestion', type: 'reminder', sourceId: 'mail-1' }] });
  assert.equal((await (await sync(macKey, { device: 'mac' })).json()).changes[0].ops[0].type, 'reminder');
  assert.equal((await post('/app/unlink', {}, { Authorization: `Bearer ${macKey}` })).status, 200);
  assert.equal((await sync(macKey, {})).status, 401);
  assert.equal((await sync(key, { savedAt: 20, snapshot: after })).status, 200, 'the other device stays on');

  assert.equal((await post('/app/unlink', {}, { Authorization: `Bearer ${key}` })).status, 200);
  seen = await tool('outpost_read');
  assert.equal(seen.outpost, null, 'turning it off removes the copy');
  assert.equal((await sync(key, {})).status, 401);
});
