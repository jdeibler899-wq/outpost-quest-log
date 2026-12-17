// Effects: boot sequence, sounds, number tickers, reward bursts, level-up
// banner, radio ticker and radar. Original flavor, no outside assets.

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- rank titles ----------
const RANKS = [
  [1, 'Drifter'], [3, 'Scavenger'], [5, 'Tinkerer'], [8, 'Settler'], [12, 'Ranger'],
  [16, 'Pathfinder'], [20, 'Warden'], [25, 'Outpost Chief'], [32, 'Wasteland Legend'],
];
export const rankFor = lvl => RANKS.filter(([l]) => lvl >= l).pop()[1];

// ---------- sound (synthesized, nothing to download) ----------
let ctx = null, soundOn = false;
export function setSound(on) { soundOn = on; }
function tone(freq, start, dur, type = 'square', vol = 0.05) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, ctx.currentTime + start);
  g.gain.setValueAtTime(vol, ctx.currentTime + start);
  g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + dur);
  o.connect(g).connect(ctx.destination);
  o.start(ctx.currentTime + start); o.stop(ctx.currentTime + start + dur + 0.02);
}
function crackle(len = 0.25, vol = 0.12) {
  const n = Math.floor(ctx.sampleRate * len), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() < 0.012 ? (Math.random() * 2 - 1) : 0;
  const s = ctx.createBufferSource(), g = ctx.createGain();
  g.gain.value = vol; s.buffer = buf; s.connect(g).connect(ctx.destination); s.start();
}
export function sfx(name) {
  if (!soundOn) return;
  try {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    switch (name) {
      case 'tab': tone(1200, 0, 0.03, 'square', 0.025); break;
      case 'type': tone(1800 + Math.random() * 400, 0, 0.012, 'square', 0.015); break;
      case 'done': tone(660, 0, 0.07); tone(990, 0.07, 0.12); break;
      case 'undo': tone(330, 0, 0.1, 'sawtooth', 0.03); break;
      case 'level': [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.09, 0.22, 'square', 0.045)); break;
      case 'perk': [784, 988, 1175].forEach((f, i) => tone(f, i * 0.12, 0.3, 'triangle', 0.07)); break;
      case 'alarm': tone(440, 0, 0.18, 'sawtooth', 0.04); tone(330, 0.2, 0.25, 'sawtooth', 0.04); break;
      case 'geiger': crackle(0.5, 0.18); break;
      case 'boot': tone(80, 0, 0.6, 'sine', 0.08); tone(160, 0.05, 0.4, 'sine', 0.04); break;
    }
  } catch {}
}
export function buzz(pattern) { try { navigator.vibrate?.(pattern); } catch {} }

// ---------- boot sequence ----------
export function boot(lines, then) {
  let seen = false;
  try { seen = sessionStorage.getItem('outpost-booted') === '1'; sessionStorage.setItem('outpost-booted', '1'); } catch {}
  if (seen || calm() || document.documentElement.dataset.skin === 'field') { then(); return; }
  const el = document.createElement('div');
  el.id = 'boot';
  el.innerHTML = `<div class="scr"><div class="logo">OUTPOST</div><div class="out"></div><span class="cur"></span></div><div class="skip">TAP TO SKIP</div>`;
  document.body.append(el);
  sfx('boot');
  const out = el.querySelector('.out');
  let done = false, i = 0, ch = 0;
  const finish = () => {
    if (done) return; done = true;
    el.classList.add('out');
    setTimeout(() => { el.remove(); then(); }, 420);
  };
  el.addEventListener('click', finish);
  const step = () => {
    if (done) return;
    if (i >= lines.length) { setTimeout(finish, 450); return; }
    const line = lines[i];
    if (ch <= line.length) {
      out.textContent = lines.slice(0, i).join('\n') + (i ? '\n' : '') + line.slice(0, ch);
      if (ch % 3 === 0) sfx('type');
      ch += 2;
      setTimeout(step, 12);
    } else { i++; ch = 0; setTimeout(step, 90); }
  };
  setTimeout(step, 500);
}

// ---------- number ticker ----------
const shown = new WeakMap();
export function countTo(el, to, fmt = v => v) {
  const from = shown.has(el) ? shown.get(el) : to;
  shown.set(el, to);
  if (from === to || calm()) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 600;
  const f = t => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - (1 - k) ** 3;
    el.textContent = fmt(Math.round(from + (to - from) * e));
    if (k < 1 && shown.get(el) === to) requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
}

// Segmented meter (20 cells)
export function segments(el, pct, hot = false) {
  if (!el.children.length) el.innerHTML = '<i></i>'.repeat(20);
  const n = Math.round(pct / 5);
  [...el.children].forEach((c, i) => c.classList.toggle('on', i < n));
  el.classList.toggle('hot', hot);
}

// ---------- reward bursts ----------
export function burst(x, y, text) {
  if (calm()) return;
  const f = document.createElement('div');
  f.className = 'float'; f.textContent = text;
  f.style.left = x + 'px'; f.style.top = y + 'px';
  document.body.append(f);
  setTimeout(() => f.remove(), 1300);
  for (let k = 0; k < 14; k++) {
    const s = document.createElement('i');
    s.className = 'spark';
    const a = Math.random() * Math.PI * 2, r = 30 + Math.random() * 50;
    s.style.left = x + 'px'; s.style.top = y + 'px';
    s.style.setProperty('--dx', Math.cos(a) * r + 'px'); s.style.setProperty('--dy', Math.sin(a) * r + 'px');
    document.body.append(s);
    setTimeout(() => s.remove(), 800);
  }
}

// ---------- big banner (level up, perk earned, raid) ----------
const ICONS = {
  level: '<svg viewBox="0 0 84 84"><circle cx="42" cy="42" r="36" stroke-dasharray="8 6"/><path d="M42 18l7 15 16 2-12 11 3 16-14-8-14 8 3-16-12-11 16-2z"/></svg>',
  perk: '<svg viewBox="0 0 84 84"><path d="M42 8l30 12v20c0 18-13 30-30 36C25 70 12 58 12 40V20z"/><path d="M28 42l10 10 18-20"/></svg>',
  raid: '<svg viewBox="0 0 84 84"><path d="M42 8l36 64H6z"/><path d="M42 32v18M42 58v4"/></svg>',
};
export function banner(kind, kicker, title, sub) {
  let b = document.getElementById('banner');
  if (!b) {
    b = document.createElement('div'); b.id = 'banner';
    b.addEventListener('click', () => b.classList.remove('on'));
    document.body.append(b);
  }
  b.innerHTML = `<div class="card" role="alertdialog" aria-label="${esc(title)}"><div class="icon">${ICONS[kind] || ''}</div><div class="k">${esc(kicker)}</div><div class="t">${esc(title)}</div><div class="s">${esc(sub)}</div><div class="meta" style="margin-top:14px">TAP TO CONTINUE</div></div>`;
  b.classList.add('on');
  sfx(kind === 'raid' ? 'alarm' : kind === 'perk' ? 'perk' : 'level');
  buzz(kind === 'raid' ? [80, 60, 80] : [20, 40, 20, 40, 60]);
  clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('on'), 4200);
}

// ---------- screen entrance ----------
export function enter(section) {
  if (calm()) return;
  section.classList.remove('enter'); void section.offsetWidth; section.classList.add('enter');
  const rows = section.querySelectorAll('main > *, .col > *, .list > *, .perks > *, .week > *');
  let i = 0;
  for (const r of rows) { if (i > 12) break; r.classList.add('rise'); r.style.setProperty('--i', i++); }
  setTimeout(() => { section.classList.remove('enter'); for (const r of rows) r.classList.remove('rise'); }, 600);
}

// Press feedback: a quick ripple from where the finger or pointer landed.
export function ripples() {
  document.addEventListener('pointerdown', e => {
    if (calm()) return;
    const el = e.target.closest('.btn,.chk,.item,.chip,nav.tabs a,.day,.perk,.theme,.pill,.rd span,.sw-dot');
    if (!el || el.closest('dialog form') && el.matches('.item')) return;
    const r = el.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2;
    const w = document.createElement('span');
    w.className = 'ripple';
    w.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    el.classList.add('rippling');
    el.append(w);
    setTimeout(() => { w.remove(); if (!el.querySelector('.ripple')) el.classList.remove('rippling'); }, 550);
  }, { passive: true });
}
export function glitch(el) {
  if (calm()) return;
  el.classList.remove('glitch'); void el.offsetWidth; el.classList.add('glitch');
}

// ---------- radio ticker ----------
const FLAVOR = [
  'Dust storm rolling over the eastern flats. Good day to stay inside and clear the inbox.',
  'Caravan sighted near the old water tower. Traders report scrip is holding steady.',
  'Reminder from the Outpost council: drink water, the clean kind.',
  'Radstorm season is over. Mostly.',
  'Local mole-rat elected to nothing. Again.',
  'Generators humming. Lights on. Morale holding.',
  'Scavengers report a working toaster. Celebrations planned.',
  'Static on channel 3. If you can hear this, finish your main quest.',
  'Weather: hot, then less hot. Chance of glowing sky after dusk.',
  'Wanderer sighted carrying a standing desk across the dunes. Unconfirmed.',
];
export function ticker(el, facts) {
  const lines = [...facts, ...FLAVOR.sort(() => Math.random() - 0.5).slice(0, 4)];
  const text = lines.map(esc).join('<i>◆</i>');
  const span = el.querySelector('.rail span');
  if (span.dataset.k === text) return;
  span.dataset.k = text; span.innerHTML = text;
  span.style.setProperty('--dur', Math.max(30, Math.round(text.length / 7)) + 's');
}

// ---------- radar (desktop sidebar): one blip per open quest ----------
export function radar(el, blips) {
  const pts = blips.slice(0, 14).map((b, i) => {
    let h = 0; for (const c of b.id) h = (h * 33 + c.charCodeAt(0)) >>> 0;
    const ang = (h % 360) * Math.PI / 180, r = 22 + (h >> 9) % 62;
    const x = 100 + Math.cos(ang) * r, y = 100 + Math.sin(ang) * r;
    const delay = (((ang * 180 / Math.PI) + 90) % 360) / 360 * 4;
    return `<circle class="blip" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${b.main ? 4.5 : 3}" fill="currentColor" style="animation-delay:${delay.toFixed(2)}s"><title>${esc(b.title)}</title></circle>`;
  }).join('');
  el.innerHTML = `<svg viewBox="0 0 200 200" style="color:var(--c)" aria-hidden="true">
    <circle cx="100" cy="100" r="92" fill="none" stroke="var(--c3)"/><circle cx="100" cy="100" r="62" fill="none" stroke="var(--c4)"/><circle cx="100" cy="100" r="32" fill="none" stroke="var(--c4)"/>
    <path d="M8 100h184M100 8v184" stroke="var(--c4)"/>
    <g class="sweep"><path d="M100 100L100 8A92 92 0 0 0 35 35z" fill="url(#sw)"/><path d="M100 100L100 8" stroke="var(--c)" stroke-width="1.5"/></g>
    <defs><linearGradient id="sw" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="var(--c)" stop-opacity=".35"/><stop offset="1" stop-color="var(--c)" stop-opacity="0"/></linearGradient></defs>
    ${pts}</svg><div class="lbl">${blips.length} OPEN ${blips.length === 1 ? 'SIGNAL' : 'SIGNALS'}</div>`;
}
