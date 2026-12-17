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

const fmtTime = iso => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const nextRun = () => {
  // 7 AM and 5 PM Eastern, shown in local time.
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  return h >= 7 && h < 17 ? '5 PM' : '7 AM';
};

export function mountInbox(el, { getKey, getFirebase, toast = () => {} }) {
  let doc = null, unsub = null, ref = null, fb = null, keyNow = null, open = { fyi: false };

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
    toast(`${keys.length === 1 ? 'Cleared' : `Cleared ${keys.length}`}. Archived in Gmail at ${nextRun()}`);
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

  function row(i) {
    return `<div class="ib-item ${i.kind === 'action' ? 'act' : ''}" data-key="${esc(i.key)}">
      <div class="ib-txt">
        <div class="ib-from">${esc(i.from)}${i.acct ? `<span class="ib-acct">${esc(i.acct)}</span>` : ''}</div>
        <div class="ib-subj">${esc(i.subject)}</div>
        ${i.summary ? `<div class="ib-sum">${esc(i.summary)}</div>` : ''}
      </div>
      <div class="ib-btns">
        ${i.url ? `<a class="btn" href="${esc(i.url)}" target="_blank" rel="noopener">Reply</a>` : ''}
        <button class="btn" type="button" data-ib="clear">Clear</button>
      </div>
    </div>`;
  }

  function draw() {
    const key = getKey();
    if (!key) { el.innerHTML = ''; el.classList.add('hide'); return; }
    el.classList.remove('hide');
    const head = (meta = '') => `<div class="row lbl" style="margin-bottom:8px"><span>Inbox</span><span>${meta}</span></div>`;
    if (!doc || doc.note === 'offline' || doc.note === 'error' || !doc.runAt) {
      const msg = !doc ? 'Loading your email summary…'
        : doc.note === 'offline' ? 'Your email summary shows in the web app, not this preview.'
        : doc.note === 'error' ? 'Couldn’t load the email summary. Check that the latest Firestore rules are published.'
        : `No summary yet. The first one lands at ${nextRun()}.`;
      el.innerHTML = head() + `<div class="empty">${esc(msg)}</div>`;
      return;
    }
    const { items, bulkKeys } = visible(doc, localCleared());
    const act = items.filter(i => i.kind === 'action'), fyi = items.filter(i => i.kind !== 'action');
    const slot = doc.slot === 'evening' ? 'Evening brief' : 'Morning brief';
    let h = head(`${slot} · ${esc(fmtTime(doc.runAt))}`) + `<div class="box ib">`;
    if (doc.headline) h += `<div class="ib-head">${esc(doc.headline)}</div>`;
    if (act.length) h += `<div class="lbl ib-sec">Needs you · ${act.length}</div>` + act.map(row).join('');
    if (fyi.length) {
      const shown = open.fyi ? fyi : fyi.slice(0, 3);
      h += `<div class="lbl ib-sec">Worth a look · ${fyi.length}</div>` + shown.map(row).join('');
      if (fyi.length > 3) h += `<button class="btn ib-more" type="button" data-ib="more">${open.fyi ? 'Show fewer' : `Show ${fyi.length - 3} more`}</button>`;
    }
    if (bulkKeys.length) {
      h += `<div class="ib-bulk"><div><div class="ib-subj">${bulkKeys.length} promos and updates</div>${doc.bulk?.note ? `<div class="ib-sum">${esc(doc.bulk.note)}</div>` : ''}</div><button class="btn" type="button" data-ib="bulk">Clear all</button></div>`;
    }
    if (!act.length && !fyi.length && !bulkKeys.length) h += `<div class="ib-head">Inbox zero. Nothing left from this brief.</div>`;
    else if (items.length > 1) h += `<button class="btn ib-all" type="button" data-ib="all">Clear everything shown</button>`;
    el.innerHTML = h + `</div>`;
  }

  el.addEventListener('click', e => {
    const b = e.target.closest('[data-ib]');
    if (!b || !doc) return;
    const { items, bulkKeys } = visible(doc, localCleared());
    const what = b.dataset.ib;
    if (what === 'clear') clear([b.closest('[data-key]').dataset.key]);
    else if (what === 'bulk') clear(bulkKeys);
    else if (what === 'all') clear([...items.map(i => i.key), ...bulkKeys]);
    else if (what === 'more') { open.fyi = !open.fyi; draw(); }
  });

  return { refresh: () => { connect(); draw(); } };
}
