// Places for tasks. Apple Maps does the searching: "Find in Apple Maps" opens
// it with what you typed, and a shared Apple Maps link pasted back into the
// place box pins the exact spot (item.geo), so the task opens right there.

const URL_RE = /https?:\/\/(?:maps\.apple\.com|maps\.apple|collections\.apple\.com)\/\S*/i;

// Link that opens a task's place. A pinned link or coordinates open the exact spot.
export function mapsUrl(name, geo) {
  if (geo?.url) return geo.url;
  const q = encodeURIComponent(name || geo?.addr || 'Pin');
  return geo?.lat != null ? `https://maps.apple.com/?q=${q}&ll=${geo.lat},${geo.lon}` : `https://maps.apple.com/?q=${q}`;
}

// Apple Maps search for typed text (it searches near you).
export const findUrl = text => `https://maps.apple.com/?q=${encodeURIComponent(text.trim())}`;

const num = v => (v != null && v !== '' && !Number.isNaN(+v) ? +(+v).toFixed(6) : null);

// Text pasted from Apple Maps (Share → Copy, or the link on its own).
// Returns { name, geo } or null when there is no Apple Maps link in it.
export function parseMapsLink(text, fallbackName = '') {
  const m = String(text || '').match(URL_RE);
  if (!m) return null;
  const url = m[0].replace(/[).,]+$/, '');
  let name = String(text).replace(m[0], '').replace(/\s+/g, ' ').trim();
  const geo = { url };
  try {
    const u = new URL(url), q = u.searchParams;
    const ll = (q.get('ll') || q.get('coordinate') || q.get('sll') || '').split(',');
    const lat = num(ll[0]), lon = num(ll[1]);
    if (lat != null && lon != null) { geo.lat = lat; geo.lon = lon; }
    const addr = q.get('address'); if (addr) geo.addr = addr;
    name ||= q.get('name') || q.get('q') || '';
  } catch {}
  name ||= fallbackName || geo.addr?.split(',')[0] || 'Pinned place';
  return { name, geo };
}

// Wire a place text box: "Find in Apple Maps" button plus paste-a-link pinning.
// onChange({ name, geo }) runs on typing (geo undefined: keep any pin) and when a link is pasted.
export function attachPlaceBox(input, onChange) {
  const row = document.createElement('div');
  row.className = 'pfind';
  row.innerHTML = `<button type="button" class="btn">Find in Apple Maps</button><span class="meta">Pick the spot there, tap Share, then Copy, and paste it here to pin it.</span>`;
  (input.closest('label') || input).after(row);
  let before = input.value;
  row.querySelector('button').addEventListener('click', () => {
    const t = input.value.trim();
    window.open(t ? findUrl(t) : 'https://maps.apple.com/', '_blank', 'noopener');
  });
  input.addEventListener('focus', () => { before = input.value; });
  input.addEventListener('input', () => {
    const hit = parseMapsLink(input.value, before);
    if (hit) { input.value = hit.name; onChange(hit, false); }
    else { before = input.value; onChange({ name: input.value.trim() || null, geo: undefined }, true); } // undefined = keep the pin while renaming
  });
}
