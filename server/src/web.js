// Everything that isn't MCP: signing in with GitHub (for Claude, and to connect
// the app), and the app's sync calls. Only the owner's GitHub account gets in.

import { AuthorizationError, CimdFetchError, authorizationErrorRedirect } from '@cloudflare/workers-oauth-provider';
import { random, sha256, store } from './util.js';

const escape = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const plain = (text, status = 400) => new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

function page(title, body, headers = new Headers()) {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  if (!headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  headers.set('X-Frame-Options', 'DENY');
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title><style>body{font:17px/1.5 system-ui;max-width:26rem;margin:15vh auto;padding:0 1.5rem}button{font:inherit;padding:.6rem 1.2rem;margin-right:.5rem}</style><h1>${escape(title)}</h1>${body}`, { headers });
}

// Where an approval may be sent: Claude's apps, or Claude Code on this computer.
// Without this, anyone could register their own app and ask for access.
function claudeRedirect(uri) {
  let u;
  try { u = new URL(uri); } catch { return false; }
  if (['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'].includes(u.href)) return true;
  return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
}

function toGitHub(env, url, path, state, headers = new Headers()) {
  const to = new URL('https://github.com/login/oauth/authorize');
  to.search = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: url.origin + path, state, allow_signup: 'false' });
  headers.set('Location', to.href);
  return new Response(null, { status: 302, headers });
}

// The signed-in GitHub user's number, or null. GitHub's token is used once and dropped.
async function githubId(env, url, path) {
  const code = url.searchParams.get('code');
  if (!code) return null;
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: url.origin + path }),
  });
  const token = res.ok ? (await res.json()).access_token : null;
  if (!token) return null;
  const me = await fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'outpost-connector', Accept: 'application/vnd.github+json' } });
  return me.ok ? (await me.json()).id : null;
}

const isOwner = (env, id) => id != null && String(id) === String(env.OWNER_GITHUB_ID);
const DENIED = 'That GitHub account can’t use this connector.';

async function authorize(request, env, url) {
  const oauth = env.OAUTH_PROVIDER;
  if (request.method === 'GET') {
    const asked = await oauth.parseAuthRequest(request);
    if (!claudeRedirect(asked.redirectUri)) return plain('Only Claude can connect to this.', 403);
    const details = await oauth.describeConsent(asked);
    const consent = await oauth.beginConsent(asked);
    return page('Let Claude use Outpost?', `<p>Claude will be able to read and change your quests and lists. Access goes to <strong>${escape(details.redirectHost)}</strong>.</p>${details.redirectIsLoopback ? '<p>This is an app on your computer. Continue only if you just started connecting it.</p>' : ''}<form method="post"><input type="hidden" name="handle" value="${escape(consent.handle)}"><button name="decision" value="approve">Sign in with GitHub</button><button name="decision" value="deny">Cancel</button></form>`, consent.headers);
  }
  const form = await request.formData(), handle = String(form.get('handle'));
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const approved = await oauth.approveConsent(request, handle);
  const { state, headers } = await oauth.beginUpstream(approved.request, { headers: approved.headers });
  return toGitHub(env, url, '/callback', state, headers);
}

async function callback(request, env, url) {
  const oauth = env.OAUTH_PROVIDER;
  const { request: asked, headers } = await oauth.finishUpstream(request);
  const id = await githubId(env, url, '/callback');
  if (!isOwner(env, id)) {
    headers.set('Location', authorizationErrorRedirect(asked, 'access_denied'));
    return new Response(null, { status: 302, headers });
  }
  const { redirectTo } = await oauth.completeAuthorization({ request: asked, userId: String(id), metadata: {}, scope: asked.scope, props: { githubId: id } });
  headers.set('Location', redirectTo);
  return new Response(null, { status: 302, headers });
}

// Connecting the app: it opens /pair with the hash of a secret it made, the
// owner signs in, and only the app that holds the secret can swap the code for
// a key.
const COOKIE = '__Host-outpost-pair';
const cookie = (value, age) => `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
const challengeOk = c => /^[A-Za-z0-9_-]{43}$/.test(c || '');

async function pair(request, env, url) {
  const challenge = url.searchParams.get('challenge');
  if (!challengeOk(challenge)) return plain('Start this from Outpost’s Settings.');
  if (request.method === 'GET') return page('Connect Outpost?', '<p>Claude will be able to read and change your quests and lists.</p><form method="post"><button>Sign in with GitHub</button></form>');
  const state = random(24);
  await store(env).keep('pair', state, challenge, 600);
  return toGitHub(env, url, '/callback/pair', state, new Headers({ 'Set-Cookie': cookie(state, 600) }));
}

async function pairCallback(request, env, url) {
  const state = url.searchParams.get('state');
  const mine = (request.headers.get('Cookie') || '').split(/;\s*/).includes(`${COOKIE}=${state}`);
  const challenge = state && mine ? await store(env).take('pair', state) : null;
  if (!challenge) return plain('That sign-in expired. Start again from Outpost’s Settings.');
  if (!isOwner(env, await githubId(env, url, '/callback/pair'))) return plain(DENIED, 403);
  const code = random(32);
  await store(env).keep('code', code, challenge, 300);
  return new Response(null, { status: 302, headers: { Location: `outpost://paired?code=${code}`, 'Set-Cookie': cookie('', 0) } });
}

async function app(request, env, url) {
  if (request.method !== 'POST') return plain('Not found', 404);
  if (Number(request.headers.get('Content-Length') || 0) > 1_500_000) return plain('Too large', 413);
  const raw = await request.text();
  if (raw.length > 1_500_000) return plain('Too large', 413);
  let body;
  try { body = JSON.parse(raw || '{}') || {}; } catch { return plain('Not JSON'); }
  if (url.pathname === '/pair/token') {
    const { code, verifier } = body;
    const challenge = typeof code === 'string' && typeof verifier === 'string' ? await store(env).take('code', code) : null;
    if (!challenge || challenge !== await sha256(verifier)) return plain('Not allowed', 401);
    return Response.json({ key: await store(env).newDevice() });
  }
  const key = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('Authorization') || '')?.[1];
  if (url.pathname === '/app/sync') {
    if (typeof body.device !== 'string' || !body.device) return plain('device is missing');
    const out = key ? await store(env).sync(key, body) : null;
    return out ? Response.json(out) : plain('Not allowed', 401);
  }
  if (url.pathname === '/app/unlink') return key && await store(env).unlink(key) ? Response.json({}) : plain('Not allowed', 401);
  return plain('Not found', 404);
}

export const web = {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/authorize') return await authorize(request, env, url);
      if (url.pathname === '/callback') return await callback(request, env, url);
      if (url.pathname === '/pair') return await pair(request, env, url);
      if (url.pathname === '/callback/pair') return await pairCallback(request, env, url);
      if (url.pathname === '/pair/token' || url.pathname.startsWith('/app/')) return await app(request, env, url);
      return plain('Not found', 404);
    } catch (e) {
      if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
      if (e instanceof AuthorizationError || e instanceof CimdFetchError) return plain('That sign-in couldn’t be completed. Start again.');
      throw e;
    }
  },
};
