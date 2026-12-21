// Quest links (buttons on the right of a quest) and file attachments.
//
// Links live on the item as item.links = [{label, url}] and sync with it.
// Files can be big, so the bytes stay in this browser's IndexedDB and only
// {id, name, type, size} sits on the item. They open on the device that
// attached them.

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const HOSTS = [
  [/(^|\.)claude\.ai$/, 'Claude'],
  [/(^|\.)notion\.(so|site)$/, 'Notion'],
  [/(^|\.)(docs|drive|sheets|slides)\.google\.com$/, 'Drive'],
  [/(^|\.)mail\.google\.com$/, 'Gmail'],
  [/(^|\.)github\.com$/, 'GitHub'],
  [/(^|\.)canvas\./, 'Canvas'],
];
export const LINK_PRESETS = [['Claude', 'https://claude.ai/new'], ['Notion', 'https://www.notion.so/']];
export const MAX_LINKS = 6;

export function cleanUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) { if (!/^[\w-]+(\.[\w-]+)+(\/|$|\?|#)/.test(u)) return null; u = 'https://' + u; }
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; }
}

export function labelFor(url) {
  try {
    const h = new URL(url).hostname;
    for (const [re, l] of HOSTS) if (re.test(h)) return l;
    const w = h.replace(/^www\./, '').split('.').slice(-2, -1)[0] || 'link';
    return w[0].toUpperCase() + w.slice(1);
  } catch { return 'Link'; }
}

// One per line: "https://…" or "Label | https://…".
export function parseLinks(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const t = line.trim(); if (!t) continue;
    const i = t.indexOf('|');
    const url = cleanUrl(i >= 0 ? t.slice(i + 1) : t);
    if (!url) continue;
    const label = (i >= 0 ? t.slice(0, i).trim() : '').slice(0, 20) || labelFor(url);
    if (!out.some(l => l.url === url)) out.push({ label, url });
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}
export const linksText = links => (links || []).map(l => `${l.label} | ${l.url}`).join('\n');

// Buttons for a row. Plain anchors, so they never trigger the row's edit.
export function linkButtons(links) {
  if (!links?.length) return '';
  return `<div class="qlinks">${links.map(l => `<a class="qlink k-${esc(labelFor(l.url).toLowerCase())}" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" title="${esc(l.url)}">${esc(l.label)}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg></a>`).join('')}</div>`;
}

// ---------- files ----------
const DB = 'outpost-files', STORE = 'f';
const open = () => new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = async (mode, fn) => {
  const db = await open();
  return new Promise((res, rej) => { const t = db.transaction(STORE, mode), q = fn(t.objectStore(STORE)); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); });
};

export const MAX_FILE = 25 * 1024 * 1024;
export async function storeFile(file) {
  if (file.size > MAX_FILE) throw new Error(`${file.name} is over 25 MB`);
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  await tx('readwrite', s => s.put(file, id));
  return { id, name: file.name, type: file.type || '', size: file.size };
}
export const getFile = id => tx('readonly', s => s.get(id));
export const dropFile = id => tx('readwrite', s => s.delete(id)).catch(() => {});
// Files whose task is gone. Done when the app opens, so Undo can still bring a
// task back with its files. Ids start with the time they were made; anything from
// the last day is left alone, since another tab may still be filing it.
export async function sweepFiles(used) {
  try { for (const id of await tx('readonly', s => s.getAllKeys())) if (!used.has(id) && parseInt(id.slice(0, 8), 36) < Date.now() - 864e5) await dropFile(id); } catch {}
}
export const sizeText = n => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
export async function openFile(f) {
  const b = await getFile(f.id);
  if (!b) return false;
  const url = URL.createObjectURL(b);
  const a = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener', download: /^(image|application\/pdf|text)/.test(f.type) ? '' : f.name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
