// Inbox card: the twice-daily email summary.
//
// A scheduled Claude task reads Gmail at 7 AM and 5 PM Eastern, summarizes it
// and writes one Firestore doc, drops/{key} (see tools/inbox-drop.mjs). The
// key is a long random string that only the task and this app know; it lives
// in settings (synced) and comes in once through a link: #inbox=KEY.
//
// Doc shape:
//   { v: 1, runAt: ISO, slot: 'morning'|'evening', headline,
//     items: [{ key, acct, from, subject, summary, kind: 'action'|'fyi', url }],
//     bulk: { count, keys: [...], note },        promos and updates, cleared as one
//     cleared: { key: ISO },                     written here: archive these
//     archived: { key: ISO } }                   written by the task once done
// Clearing hides the email now; the next run archives it in Gmail.

const LOCAL = 'outpost-inbox-cleared';
const DAY = 864e5;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Take the key from an #inbox=KEY link and tidy the address bar.
export function inboxKeyFromHash() {
  const m = location.hash.match(/inbox=([\w-]{32,})/);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search);
  return m[1];
}

const localCleared = () => { try { return JSON.parse(localStorage.getItem(LOCAL) || '{}'); } catch { return {}; } };
function rememberCleared(keys) {
  const c = localCleared(), t = new Date().toISOString(), old = Date.now() - 14 * DAY;
  for (const k of keys) c[k] = t;
  for (const [k, v] of Object.entries(c)) if (Date.parse(v) < old) delete c[k];
  try { localStorage.setItem(LOCAL, JSON.stringify(c)); } catch {}
}

// Which emails are still to show, given the doc and what was cleared here.
export function visible(doc, local = {}) {
  const gone = k => doc.cleared?.[k] || doc.archived?.[k] || local[k];
  const items = (doc.items || []).filter(i => !gone(i.key));
  const bulkKeys = (doc.bulk?.keys || []).filter(k => !gone(k));
  return { items, bulkKeys };
}

const SHOWN = 4;               // emails listed before "Show more"
const nextRun = () => {
  // 7 AM and 5 PM Eastern, shown in local time.
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  return h >= 7 && h < 17 ? '5 PM' : '7 AM';
};

export function mountInbox(el, { getKey, getFirebase, toast = () => {} }) {
  let doc = null, unsub = null, ref = null, fb = null, keyNow = null, all = false, drawn = null;

  async function connect() {
    const key = getKey();
    if (key === keyNow) return;
    keyNow = key; unsub?.(); unsub = null; doc = null;
    if (!key) return draw();
    fb = await getFirebase().catch(() => null);
    if (!fb) { doc = { note: 'offline' }; return draw(); }
    ref = fb.sdk.doc(fb.db, 'drops', key);
    unsub = fb.sdk.onSnapshot(ref, snap => { doc = snap.exists() ? snap.data() : {}; draw(); },
      e => { console.warn('inbox', e); doc = { note: 'error' }; draw(); });
    draw();
  }

  async function clear(keys) {
    if (!keys.length) return;
    rememberCleared(keys);
    draw();
    toast(`${keys.length === 1 ? 'Email' : `${keys.length} emails`} will be archived in Gmail at ${nextRun()}`);
    if (!ref) return;
    try {
      await fb.sdk.runTransaction(fb.db, async tx => {
        const cur = (await tx.get(ref)).data() || {};
        const c = { ...(cur.cleared || {}) }, t = new Date().toISOString(), old = Date.now() - 14 * DAY;
        for (const k of keys) c[k] = t;
        for (const [k, v] of Object.entries(c)) if (Date.parse(v) < old) delete c[k];
        tx.update(ref, { cleared: c });
      });
    } catch (e) { console.warn('inbox clear', e); }
  }

  const later = () => `title="Archived in Gmail at ${nextRun()}"`;
  const row = i => `<div class="mail" data-key="${esc(i.key)}">
      <div class="m-txt"><b>${esc(i.subject)}</b><span class="m-from">${esc(i.from)}</span>${i.summary ? `<p>${esc(i.summary)}</p>` : ''}</div>
      <div class="btns">${i.url ? `<a class="btn" href="${esc(i.url)}" target="_blank" rel="noopener">Reply</a>` : ''}<button class="btn" type="button" data-ib="clear" ${later()}>Archive</button></div>
    </div>`;

  // Hidden when there is no summary or nothing left in it.
  function html() {
    if (!getKey() || doc?.note === 'offline') return '';
    const wrap = (body, action = '') => `<section><div class="sec-h"><h2>Email</h2>${action}</div><div class="rows">${body}</div></section>`;
    if (!doc) return wrap('<div class="mail wait" aria-label="Loading"><i></i><i></i></div>'.repeat(3));
    if (doc.note === 'error') return wrap('<p class="err">Couldn’t load your email summary. Reload to try again.</p>');
    const { items, bulkKeys } = visible(doc, localCleared());
    if (!items.length && !bulkKeys.length) return '';
    const list = [...items.filter(i => i.kind === 'action'), ...items.filter(i => i.kind !== 'action')];
    const more = list.length > SHOWN + 1;
    return wrap((all || !more ? list : list.slice(0, SHOWN)).map(row).join('')
      + (more ? `<button class="btn more" type="button" data-ib="more">Show ${all ? 'less' : 'more'}</button>` : '')
      + (bulkKeys.length ? `<div class="mail"><div class="m-txt"><b>${bulkKeys.length} promotions and updates</b></div><div class="btns"><button class="btn" type="button" data-ib="bulk" ${later()}>Archive promotions</button></div></div>` : ''),
      items.length > 1 ? `<button class="btn" type="button" data-ib="all" ${later()}>Archive all</button>` : '');
  }
  function draw() {
    const h = html();
    if (h === drawn) return;
    drawn = h; el.innerHTML = h; el.classList.toggle('hide', !h);
  }

  el.addEventListener('click', e => {
    const b = e.target.closest('[data-ib]');
    if (!b || !doc) return;
    const { items, bulkKeys } = visible(doc, localCleared());
    const what = b.dataset.ib;
    if (what === 'clear') clear([b.closest('[data-key]').dataset.key]);
    else if (what === 'bulk') clear(bulkKeys);
    else if (what === 'all') clear([...items.map(i => i.key), ...bulkKeys]);
    else if (what === 'more') { all = !all; draw(); }
  });

  return { refresh: () => { connect(); draw(); } };
}
