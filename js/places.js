// Place search for tasks. Uses Photon, a free OpenStreetMap search made for
// type-ahead (https://photon.komoot.io), biased toward where you are. A chosen
// place keeps its coordinates, so Apple Maps opens on the exact spot.
// The public server is meant for light use, so searches are debounced and
// only run after 3 letters.

const NEAR_KEY = 'outpost-near';

export function mapsUrl(name, geo) {
  const q = encodeURIComponent(name || geo?.addr || 'Pin');
  return geo?.lat != null ? `https://maps.apple.com/?q=${q}&ll=${geo.lat},${geo.lon}` : `https://maps.apple.com/?q=${q}`;
}

export function nearCached() {
  try { const n = JSON.parse(localStorage.getItem(NEAR_KEY)); return n && Date.now() - n.at < 7 * 864e5 ? n : null; } catch { return null; }
}

// Ask the browser for a rough location once in a while (the user is asked the first time).
export function refreshNear() {
  const n = nearCached();
  if (n && Date.now() - n.at < 864e5) return Promise.resolve(n);
  if (!navigator.geolocation) return Promise.resolve(n);
  return new Promise(res => navigator.geolocation.getCurrentPosition(
    p => { const v = { lat: +p.coords.latitude.toFixed(3), lon: +p.coords.longitude.toFixed(3), at: Date.now() }; try { localStorage.setItem(NEAR_KEY, JSON.stringify(v)); } catch {} res(v); },
    () => res(n), { maximumAge: 36e5, timeout: 8000, enableHighAccuracy: false }));
}

function label(p) {
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  const name = p.name || street || p.city || '';
  const addr = [p.name && street, p.city || p.town || p.village, p.state].filter(Boolean).join(', ');
  return { name, addr };
}

const miles = (a, b) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 3959 * 2 * Math.asin(Math.sqrt(h));
};

let ctl = null;
export async function searchPlaces(q, near = nearCached()) {
  q = q.trim();
  if (q.length < 3) return [];
  ctl?.abort(); ctl = new AbortController();
  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', q); u.searchParams.set('limit', '6'); u.searchParams.set('lang', 'en');
  if (near) { u.searchParams.set('lat', near.lat); u.searchParams.set('lon', near.lon); }
  const r = await fetch(u, { signal: ctl.signal });
  if (!r.ok) throw new Error('search ' + r.status);
  const j = await r.json();
  return (j.features || []).map(f => {
    const { name, addr } = label(f.properties || {});
    const [lon, lat] = f.geometry?.coordinates || [];
    const out = { name, addr, lat: +(+lat).toFixed(6), lon: +(+lon).toFixed(6) };
    if (near && lat != null) out.mi = miles(near, out);
    return out;
  }).filter(x => x.name && !Number.isNaN(x.lat));
}

// Best effort: give a typed place real coordinates by taking the closest match.
export async function resolvePlace(name) {
  const near = nearCached();
  if (!near || !name) return null;
  try {
    const hits = await searchPlaces(name, near);
    const best = hits.find(h => h.mi != null && h.mi < 30);
    return best ? { lat: best.lat, lon: best.lon, addr: best.addr, name: best.name } : null;
  } catch { return null; }
}

// A type-ahead under a text input. onPick({name, geo}) runs when a result is chosen.
export function attachPlaceSearch(input, onPick) {
  const list = document.createElement('div');
  list.className = 'psug'; list.setAttribute('role', 'listbox'); list.hidden = true;
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'false');
  input.after(list);
  let t, items = [], active = -1, asked = false;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const show = html => { list.innerHTML = html; list.hidden = !html; input.setAttribute('aria-expanded', String(!!html)); };
  const draw = () => show(items.map((p, i) => `<button type="button" role="option" class="psug-i ${i === active ? 'on' : ''}" data-i="${i}">
      <b>${esc(p.name)}</b><span>${esc(p.addr)}${p.mi != null ? ` · ${p.mi < 10 ? p.mi.toFixed(1) : Math.round(p.mi)} mi` : ''}</span></button>`).join('')
    + (items.length ? '<div class="psug-src">Search: OpenStreetMap</div>' : ''));
  const run = async () => {
    const q = input.value;
    if (q.trim().length < 3) { items = []; show(''); return; }
    try { items = await searchPlaces(q); active = -1; draw(); if (!items.length) show('<div class="psug-src">No matches. It will be saved as typed.</div>'); }
    catch (e) { if (e.name !== 'AbortError') show('<div class="psug-src">Place search is offline. It will be saved as typed.</div>'); }
  };
  input.addEventListener('focus', () => { if (!asked) { asked = true; refreshNear(); } });
  input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 350); onPick({ name: input.value.trim() || null, geo: null }, true); });
  input.addEventListener('keydown', e => {
    if (list.hidden || !items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; draw(); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); e.stopPropagation(); pick(items[active]); }
    else if (e.key === 'Escape') { e.stopPropagation(); show(''); }
  });
  const pick = p => { input.value = p.name; show(''); onPick({ name: p.name, geo: { lat: p.lat, lon: p.lon, addr: p.addr } }, false); };
  list.addEventListener('pointerdown', e => e.preventDefault()); // keep focus in the input
  list.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) pick(items[+b.dataset.i]); });
  input.addEventListener('blur', () => setTimeout(() => show(''), 150));
}
