// Task alerts. While the app is open (or the tab is in the background), alerts
// fire at their time through the service worker. When the app was closed, the
// next open shows a recap of what was missed. Alerts with the app fully closed
// need a push sender; see README "Notifications".
//
// settings.notify = { on: false, lead: 10 }   lead = minutes before the time
// item.alert      = undefined (use the default) | 'none' | minutes before

import { addDays, fromKey } from './dates.js';

const FIRED_KEY = 'outpost-alerts-fired';
const SEEN_KEY = 'outpost-alerts-seen';
let timers = [];

export const LEADS = [[0, 'At the time'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before'], [120, '2 hours before'], [1440, '1 day before']];

export const supported = () => 'Notification' in window && 'serviceWorker' in navigator;
export const permission = () => (supported() ? Notification.permission : 'unsupported');
export const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isiPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export async function ask() {
  if (!supported()) return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}

const read = k => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

// Every alert due between `from` and `to` (ms). items come from itemsOn() per day.
export function alertsBetween(state, itemsOn, from, to) {
  const out = [], set = state.settings.notify || {};
  if (!set.on) return out;
  for (let d = keyOf(new Date(from - 864e5 * 2)); fromKey(d).getTime() <= to + 864e5 * 2; d = addDays(d, 1)) {
    for (const it of itemsOn(state, d)) {
      if (!it.time || it.done || it.type === 'review' || it.alert === 'none') continue;
      const lead = it.alert != null ? +it.alert : +(set.lead ?? 10);
      const [h, m] = it.time.split(':').map(Number);
      const at = fromKey(d); at.setHours(h, m, 0, 0);
      const fire = at.getTime() - lead * 60000;
      if (fire >= from && fire <= to) out.push({ key: `${it.id}@${d}@${it.time}`, fire, at: at.getTime(), it, day: d, lead });
    }
  }
  return out.sort((a, b) => a.fire - b.fire);
}
const keyOf = dt => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

function body(a, fmtTime) {
  const when = a.lead === 0 ? 'Now' : a.lead >= 1440 ? `Tomorrow ${fmtTime(a.it.time)}` : `${fmtTime(a.it.time)} · in ${a.lead >= 60 ? a.lead / 60 + ' hr' : a.lead + ' min'}`;
  return [when, a.it.place].filter(Boolean).join(' · ');
}

async function show(a, fmtTime) {
  const fired = read(FIRED_KEY);
  if (fired[a.key]) return;
  fired[a.key] = Date.now(); write(FIRED_KEY, fired);
  const opts = { body: body(a, fmtTime), tag: a.key, icon: 'icon-192.png', badge: 'icon-192.png', data: { url: './#stat' } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(a.it.title, opts);
    else new Notification(a.it.title, opts);
  } catch {}
}

// Set timers for the next 36 hours. Call after every change.
export function schedule(state, itemsOn, fmtTime) {
  timers.forEach(clearTimeout); timers = [];
  if (permission() !== 'granted' || !state.settings.notify?.on) return;
  const now = Date.now(), fired = read(FIRED_KEY);
  for (const a of alertsBetween(state, itemsOn, now, now + 36 * 36e5)) {
    if (fired[a.key]) continue;
    timers.push(setTimeout(() => show(a, fmtTime), Math.max(0, a.fire - now)));
  }
  // forget old entries
  for (const k of Object.keys(fired)) if (now - fired[k] > 7 * 864e5) delete fired[k];
  write(FIRED_KEY, fired);
}

// Alerts that came due while the app was closed (last 12 hours), not done and not shown.
export function missedSinceLastOpen(state, itemsOn) {
  const now = Date.now(), seen = read(SEEN_KEY).t || now - 12 * 36e5, fired = read(FIRED_KEY);
  write(SEEN_KEY, { t: now });
  if (!state.settings.notify?.on) return [];
  return alertsBetween(state, itemsOn, Math.max(seen, now - 12 * 36e5), now).filter(a => !fired[a.key]).map(a => { fired[a.key] = now; write(FIRED_KEY, fired); return a; });
}
