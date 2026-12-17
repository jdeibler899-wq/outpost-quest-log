// Saving. The app keeps its state in this browser (localStorage). When it runs
// as a claude.ai artifact and the private per-person database is available,
// it also saves there so the data survives and follows you between devices.

const KEY = 'outpost-state-v1';

export function loadLocal() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function saveLocal(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
}

let remote = null;       // {ref} when the artifact db is usable
let timer = null;
let pending = null;

export async function connectRemote(onRemote) {
  try {
    const use = window.claude?.use;
    if (!use) return false;
    const [db, user] = await Promise.all([use('db'), use('user')]);
    if (!db || !user) return false;
    const id = await user.id();
    if (!id) return false;
    const ref = db.doc(`data/users/${id}/state`);
    const snap = await Promise.race([ref.get(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 10000))]);
    remote = { ref };
    if (snap.exists && !snap.metadata?.fromCache) {
      const data = snap.data();
      if (data && data.json) onRemote(JSON.parse(data.json));
    }
    return true;
  } catch { remote = null; return false; }
}

export function save(state) {
  state.savedAt = Date.now();
  saveLocal(state);
  pending = state;
  clearTimeout(timer);
  timer = setTimeout(flush, 800);
}

async function flush() {
  if (!remote || !pending) return;
  const s = pending; pending = null;
  try { await remote.ref.set({ json: JSON.stringify(s), savedAt: s.savedAt }); } catch {}
}

export const remoteActive = () => !!remote;
