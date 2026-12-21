// Saving. The app always keeps its state in this browser (localStorage), so it
// works offline. If a sync backend is available it also saves there, and on
// load it merges the two copies record by record (see sync.js), so edits from
// another device or browser are kept rather than overwritten.
//
// Backends:
// - claude.ai artifact preview: the private per-person artifact database.
// - (next) a shared cloud backend, used by the web app, iPhone and Watch.

import { stamp, merge } from './sync.js';

const KEY = 'outpost-state-v1';
let snapshot = null;   // last saved copy, to see what changed

const clone = s => JSON.parse(JSON.stringify(s));

export function loadLocal() {
  try {
    const raw = localStorage.getItem(KEY);
    const s = raw ? JSON.parse(raw) : null;
    snapshot = s ? clone(s) : null;
    return s;
  } catch { return null; }
}

function saveLocal(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
}

let remote = null;       // {name, pull(), push(state), subscribe(cb)}
let timer = null;
let onRemote = null;
let unsubscribe = null;  // stops listening for other devices' changes
let lastError = null;
export const syncError = () => lastError;

export function save(state) {
  stamp(snapshot, state);
  snapshot = clone(state);
  saveLocal(state);
  clearTimeout(timer);
  timer = setTimeout(flush, 800);
}

// Take a merged state as-is (its timestamps are already right).
export function adopt(state) {
  snapshot = clone(state);
  saveLocal(state);
}

// Same content, whatever order the fields are in.
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);
const same = (a, b) => canon(a) === canon(b);

async function flush() {
  if (!remote) return;
  const sent = clone(snapshot);
  try {
    const merged = await remote.push(sent);
    // The cloud copy had something this device didn't: take it in.
    if (merged && !same(merged, sent)) onRemote?.(merged);
  } catch (e) { console.warn('sync push failed', e); clearTimeout(timer); timer = setTimeout(flush, 20000); }
}

// Fetch the cloud copy now (after the app was asleep, for example).
export async function refreshRemote() {
  if (!remote) return;
  try { const theirs = await remote.pull(); if (theirs) onRemote(theirs); } catch (e) { console.warn('sync pull failed', e); }
}

// Connect a backend, pull its copy and merge it in. onMerged(state) receives
// a merged state whenever another device's changes arrive.
export async function connectRemote(getState, onMerged) {
  onRemote = theirs => {
    const merged = merge(getState(), theirs);
    adopt(merged);
    onMerged(merged);
  };
  try {
    lastError = null;
    unsubscribe?.(); unsubscribe = null;
    remote = (await firebaseBackend()) || (await artifactBackend());
    if (!remote) return false;
    const theirs = await remote.pull();
    if (theirs) onRemote(theirs);
    unsubscribe = remote.subscribe?.(theirs => { if (!same(theirs, snapshot)) onRemote(theirs); }) || null;
    clearTimeout(timer); timer = setTimeout(flush, 200);
    return true;
  } catch (e) { console.warn('sync unavailable', e); lastError = e; remote = null; return false; }
}

export const remoteName = () => remote?.name || null;

// ---------- Firebase (web app, and later the iPhone and Watch apps) ----------
// The Firebase web config is not a secret: access is guarded by sign-in and
// the Firestore rules in firestore.rules. It comes from js/firebase-config.js,
// or from Settings (saved in this browser).

const CFG_KEY = 'outpost-firebase-config';
let fb = null;           // {sdk, auth, db}

// ---------- Google sign-in that stays on this site (iPhone) ----------
// Firebase's own redirect sign-in passes through outpost-ec43d.firebaseapp.com,
// and Safari on iPhone (and the Home Screen app) walls off that site's storage,
// so the sign-in flashes and comes back empty. Instead we send the person to
// Google directly with this page as the return address, take the Google ID
// token from the address bar, and hand it to Firebase.
const PENDING_KEY = 'outpost-google-pending';
const iOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let signInNote = null;            // {ok} or {error} after coming back from Google
export const signInResult = () => { const n = signInNote; signInNote = null; return n; };
const landed = (() => {
  const h = location.hash;
  if (!/(^#|&)(id_token|error)=/.test(h)) return null;
  const p = new URLSearchParams(h.slice(1));
  history.replaceState(null, '', location.pathname + location.search + '#setup');
  return { idToken: p.get('id_token'), state: p.get('state'), error: p.get('error') };
})();
const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
function jwtPayload(t) {
  try { return JSON.parse(decodeURIComponent(escape(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))); } catch { return {}; }
}
function googleDirect(cfg) {
  const state = rand(), nonce = rand();
  localStorage.setItem(PENDING_KEY, JSON.stringify({ state, nonce, at: Date.now() }));
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.search = new URLSearchParams({
    client_id: cfg.googleClientId, redirect_uri: location.origin + location.pathname,
    response_type: 'id_token', scope: 'openid email profile', state, nonce, prompt: 'select_account',
  });
  location.assign(u.href);
  return new Promise(() => {});   // the page is leaving
}
async function finishLanded(sdk, auth) {
  if (!landed) return;
  let pend = null;
  try { pend = JSON.parse(localStorage.getItem(PENDING_KEY)); } catch {}
  localStorage.removeItem(PENDING_KEY);
  if (landed.error) { signInNote = { error: Object.assign(new Error(landed.error), { code: 'google/' + landed.error }) }; return; }
  const claims = jwtPayload(landed.idToken || '');
  if (!pend || pend.state !== landed.state || claims.nonce !== pend.nonce || Date.now() - pend.at > 15 * 60e3) {
    signInNote = { error: Object.assign(new Error('Sign-in reply did not match this device'), { code: 'google/state' }) };
    return;
  }
  try { await sdk.signInWithCredential(auth, sdk.GoogleAuthProvider.credential(landed.idToken)); signInNote = { ok: true }; }
  catch (e) { console.warn(e); signInNote = { error: e }; }
}

export async function firebaseConfig() {
  try { const c = JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); if (c?.apiKey) return c; } catch {}
  try { const m = await import('./firebase-config.js'); if (m.default?.apiKey) return m.default; } catch {}
  return null;
}

export function setFirebaseConfig(text) {
  // Accept either JSON or the `const firebaseConfig = {...}` snippet Firebase shows.
  const body = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  let cfg;
  try { cfg = JSON.parse(body); }
  catch { cfg = JSON.parse(body.replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":').replace(/'/g, '"').replace(/,\s*}/, '}')); }
  if (!cfg.apiKey || !cfg.projectId) throw new Error('missing apiKey or projectId');
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
  return cfg;
}

// The shared Firebase handle ({sdk, auth, db}), or null where it can't run.
export const firebaseHandle = () => firebase();

let fbStarting = null;
function firebase() { return fb ? Promise.resolve(fb) : (fbStarting ||= startFirebase().finally(() => { fbStarting = null; })); }
async function startFirebase() {
  if (fb) return fb;
  if (window.claude?.use) return null;          // the claude.ai preview can't reach Firebase
  const cfg = await firebaseConfig();
  if (!cfg) return null;
  const sdk = await import('./vendor/firebase.js');
  const app = sdk.initializeApp(cfg);
  const auth = sdk.getAuth(app);
  await sdk.setPersistence(auth, sdk.browserLocalPersistence);
  try { await sdk.getRedirectResult(auth); } catch (e) { console.warn(e); }
  await finishLanded(sdk, auth);
  const db = sdk.initializeFirestore(app, { localCache: sdk.persistentLocalCache() });
  fb = { sdk, auth, db };
  return fb;
}

export async function syncUser() {
  const f = await firebase();
  if (!f) return { available: false };
  const user = await new Promise(r => { const off = f.sdk.onAuthStateChanged(f.auth, u => { off(); r(u); }); });
  return { available: true, user: user ? { name: user.displayName, email: user.email } : null };
}

export async function signIn(kind = 'google') {
  const f = await firebase();
  if (!f) throw new Error('Firebase is not set up');
  const cfg = { ...(await import('./firebase-config.js').then(m => m.default, () => ({}))), ...(await firebaseConfig()) };
  if (kind === 'google' && cfg?.googleClientId && (iOS() || standalone())) return googleDirect(cfg);
  const provider = kind === 'apple' ? new f.sdk.OAuthProvider('apple.com') : new f.sdk.GoogleAuthProvider();
  if (standalone()) return f.sdk.signInWithRedirect(f.auth, provider);
  try { await f.sdk.signInWithPopup(f.auth, provider); }
  catch (e) { if (/popup/.test(e.code || '')) return f.sdk.signInWithRedirect(f.auth, provider); throw e; }
}

export async function signOutSync() {
  const f = await firebase();
  if (f) await f.sdk.signOut(f.auth);
  unsubscribe?.(); unsubscribe = null;
  remote = null;
}

async function firebaseBackend() {
  const f = await firebase();
  if (!f) return null;
  const user = await new Promise(r => { const off = f.sdk.onAuthStateChanged(f.auth, u => { off(); r(u); }); });
  if (!user) return null;
  const { sdk, db } = f;
  // One document per person: users/{uid}/sync/state. The iPhone and Watch apps
  // read and write the same document with the same merge rules.
  const ref = sdk.doc(db, 'users', user.uid, 'sync', 'state');
  const parse = snap => { const d = snap.exists() ? snap.data() : null; return d?.json ? JSON.parse(d.json) : null; };
  return {
    name: 'firebase',
    async pull() {
      return sdk.runTransaction(db, async tx => parse(await tx.get(ref)));
    },
    async push(state) {
      // read, merge, write in one transaction so two devices can't clobber each other
      return sdk.runTransaction(db, async tx => {
        const theirs = parse(await tx.get(ref));
        const merged = theirs ? merge(state, theirs) : state;
        if (theirs && same(merged, theirs)) return merged;
        tx.set(ref, { json: JSON.stringify(merged), savedAt: merged.savedAt || 0, updatedAt: sdk.serverTimestamp(), schema: 1 });
        return merged;
      });
    },
    subscribe(cb) {
      return sdk.onSnapshot(ref, snap => { if (!snap.metadata.hasPendingWrites) { const t = parse(snap); if (t) cb(t); } });
    },
  };
}

// ---------- claude.ai artifact preview: its private per-person database ----------
async function artifactBackend() {
  const use = window.claude?.use;
  if (!use) return null;
  const [db, user] = await Promise.all([use('db'), use('user')]);
  if (!db || !user) return null;
  const id = await user.id();
  if (!id) return null;
  const ref = db.doc(`data/users/${id}/state`);
  return {
    name: 'claude',
    async pull() {
      const snap = await Promise.race([ref.get(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 10000))]);
      if (!snap.exists || snap.metadata?.fromCache) return null;
      const d = snap.data();
      return d?.json ? JSON.parse(d.json) : null;
    },
    async push(s) { await ref.set({ json: JSON.stringify(s), savedAt: s.savedAt || 0 }); return s; },
  };
}
