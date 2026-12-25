import { dayKey, addDays, fromKey, weekStart, fmtDay, fmtTime, fmtHour, dowName, MONTHS_LONG, gameDay } from './dates.js';
import { sortInput, parseChunk } from './parser.js';
import { RULES, TYPES, newState, levelInfo, missCost, complete, habitCheck, fortify, rollover, weekReport, weekSummaryText, today, isOverdue, pickBonus, DEFAULT_REGIONS, REGION_COLORS, itemsOn, instance, reschedule } from './game.js';
import { ICONS, iconFor, iconSvg } from './icons.js';
import { mapsUrl, attachPlaceBox } from './places.js';
import * as notify from './notify.js';
import { smoothTyping } from './type.js';
import { describe as repeatText, track, grid, cleanRule, occursOn } from './repeat.js';
import { undoStep } from './undo.js';
import { loadLocal, save, adopt, connectRemote, refreshRemote, remoteName, syncUser, signIn, signOutSync, firebaseConfig, setFirebaseConfig, syncError, firebaseHandle, signInResult } from './store.js';
import { mountInbox, inboxKeyFromHash } from './inbox.js';
import { mountClaude, newKey } from './claude.js';
import { toICS, fromICS } from './ics.js';
import { sync as gcalSync, AuthError } from './gcal.js';
import { savedToken, forgetToken, connectGoogleCalendar } from './gcal-auth.js';
import { parseLinks, linksText, linkButtons, LINK_PRESETS, storeFile, dropFile, sweepFiles, openFile, sizeText } from './links.js';
import { ripples, boot, sfx, setSound, buzz, countTo, segments, burst, banner, enter, glitch, ticker, radar, rankFor } from './fx.js';

{
// ---------- state ----------
let state = migrate(loadLocal()) || newState();
adopt(state);                  // filling in defaults is not an edit
let drafts = [];
const ui = { tab: 'stat', calView: 'week', calSel: null, setupSec: null, allSides: false };

function migrate(s) {
  if (!s || s.v !== 1) return null;
  const base = newState();
  s.settings = { ...base.settings, ...s.settings };
  if (!Array.isArray(s.settings.regions) || !s.settings.regions.length) s.settings.regions = DEFAULT_REGIONS.map(r => ({ ...r }));
  s.settings.notify ||= { on: false, lead: 10 };
  for (const r of s.settings.regions) r.color ||= DEFAULT_REGIONS.find(d => d.id === r.id)?.color || '#5B6660';
  s.stats = { ...base.stats, ...s.stats };
  if (!s.settings.look6) { s.settings.theme = 'field'; s.settings.look6 = true; } // v0.6: move everyone to the new default look once
  s.gcal ||= { map: {} }; s.gcal.map ||= {};
  s.items ||= []; s.habits ||= []; s.history ||= {}; s.log ||= [];
  return s;
}

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const regionName = id => state.settings.regions.find(r => r.id === id)?.name || 'Unsorted';
const regionColor = id => state.settings.regions.find(r => r.id === id)?.color || '#8F978F';
const PIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/></svg>';
const placeLink = (place, geo) => place ? `<a class="place ${geo ? 'exact' : ''}" href="${esc(mapsUrl(place, geo))}" target="_blank" rel="noopener" aria-label="Open ${esc(place)} in Apple Maps" title="${esc(geo ? geo.addr || 'Pinned in Apple Maps' : 'Search Apple Maps for this')}">${PIN}<span>${esc(place)}${geo?.addr ? `<em> · ${esc(geo.addr.split(',')[0])}</em>` : ''}</span></a>` : '';
const now = () => new Date();
const tday = () => today(state, now());
const byTime = (a, b) => (a.time || '00:00').localeCompare(b.time || '00:00');
const CHECK = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 7.5l3.2 3L12 3.5"/></svg>';

// Undo: every commit remembers the state before and after it, and undoing puts
// back only what that commit changed (see undo.js).
const undoStack = [];
let committed = null;          // JSON of the state after the last commit
// Save without an undo step.
function keep() { save(state); committed = JSON.stringify(state); }
function commit(msg, { undoable = true, go = null } = {}) {
  const before = committed;
  keep();
  if (undoable && before) { undoStack.push({ before, after: committed }); if (undoStack.length > 30) undoStack.shift(); }
  render();
  gcalSoon();
  if (msg) toast(msg, undoable && undoStack.length ? undo : null, go);
  celebrate();
}
function undo() {
  const prev = undoStack.pop();
  if (!prev) { toast('Nothing to undo'); return; }
  state = undoStep(state, JSON.parse(prev.before), JSON.parse(prev.after));
  keep(); gcalSoon();
  sfx('undo');
  render();
  toast('Undone');
  seen = marks();
}

// Watch for big moments: level up, perk earned, raid.
let seen = null;
function marks() {
  return { level: levelInfo(state.stats.xp).level, raids: state.log.filter(l => l.kind === 'raid').length, perks: state.habits.filter(h => h.earned).length };
}
function celebrate() {
  const m = marks();
  if (seen) {
    if (m.raids > seen.raids) banner('raid', 'WARNING · OUTPOST RAIDED', 'RAID!', `Threat hit 100. Lost ${RULES.raidHappiness} happiness and some scrip. Defenses reset.`);
    else if (m.level > seen.level) banner('level', `RANK: ${rankFor(m.level).toUpperCase()}`, `LEVEL ${m.level}`, `Next level at ${levelInfo(state.stats.xp).need} more XP. Keep moving, wanderer.`);
    else if (m.perks > seen.perks) {
      const h = state.habits.filter(x => x.earned).sort((a, b) => (b.earned > a.earned ? 1 : -1))[0];
      banner('perk', 'PERK UNLOCKED', h ? h.perk.toUpperCase() : 'PERK', h ? `${h.name}: ${RULES.perkDays} days logged.` : '');
    }
  }
  seen = m;
}

// ---------- feedback ----------
let toastTimer;
function toast(msg, onUndo = null, go = null) {
  const t = $('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${go ? `<button type="button" class="undo go">${esc(go.label)}</button>` : ''}${onUndo ? '<button type="button" class="undo">Undo</button>' : ''}`;
  t.classList.toggle('act', !!(onUndo || go));
  if (onUndo) t.querySelector('.undo:not(.go)').onclick = () => { t.classList.remove('on'); onUndo(); };
  if (go) t.querySelector('.go').onclick = () => { t.classList.remove('on'); go.fn(); };
  t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), onUndo || go ? 6000 : 2200);
}

// Where a newly filed item lives, in words, and a way to jump there.
function whereIs(it) {
  const day = tday();
  if (it.type === 'review') return { text: 'in Needs review on Capture', tab: 'add' };
  const d = it.repeat ? (occursOn(it.repeat, it.date, day) ? day : it.date) : it.date;
  if (!d) return { text: 'in Side quests and no date on Today', tab: 'stat' };
  if (d === day) return { text: it.time ? `on Today at ${fmtTime(it.time)}` : 'on Today, under Anytime', tab: 'stat' };
  if (d <= addDays(day, 7)) return { text: `in Coming up, ${fmtDay(d)}`, tab: 'stat', day: d };
  return { text: `on the calendar, ${fmtDay(d)}`, tab: 'cal', day: d };
}
function showItem(it) {
  const w = whereIs(it);
  if (w.tab === 'cal') { ui.calSel = w.day; }
  if (!it.date) ui.allSides = true;
  if (ui.tab === w.tab) render(); else location.hash = w.tab;
  if (w.tab === 'cal') renderCal();
  setTimeout(() => {
    const el = document.querySelector(`.screen.on [data-id="${CSS.escape(it.id)}"]`);
    if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.remove('found'); void el.offsetWidth; el.classList.add('found'); }
  }, 120);
}
function filedMsg(items) {
  if (items.length !== 1) return { msg: `${items.length} items filed`, go: { label: 'Show', fn: () => showItem(items[0]) } };
  const it = items[0], w = whereIs(it);
  return { msg: `${it.title}: ${w.text}`, go: { label: 'Show', fn: () => showItem(it) } };
}
function blip(up = true) {
  if (state.settings.haptics) buzz(up ? 18 : [10, 40, 10]);
  sfx(up ? 'done' : 'undo');
}
const rewardText = r => [r.xp && `+${r.xp} XP`, r.scrip && `+${r.scrip} scrip`, r.happy && `+${r.happy} happiness`].filter(Boolean).join(' · ') || 'Done';

// ---------- settings → page ----------
function applySettings() {
  const s = state.settings, root = document.documentElement;
  const [skin, tone] = s.theme.split('-'); root.dataset.skin = skin; if (tone) root.dataset.tone = tone; else delete root.dataset.tone; root.dataset.glow = s.glow; root.dataset.scan = s.scanlines ? 'on' : 'off';
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = getComputedStyle(root).getPropertyValue('--bg').trim() || '#040806';
}

// ---------- item rows ----------
function itemRow(it, { showDate = false, cls = '', tag = false, whenText = null, flag = '', move = false } = {}) {
  const day = tday();
  const late = isOverdue(it, day);
  const when = it.done ? 'Done' : late ? 'Overdue' : showDate && it.date && !it.occ ? `${dowName(it.date)} ${fmtTime(it.time)}` : it.time ? fmtTime(it.time) : '';
  let meta = tag ? regionName(it.region) : [regionName(it.region), TYPES[it.type]].join(' · ');
  if (it.files?.length) meta += ` · ${it.files.length} file${it.files.length > 1 ? 's' : ''}`;
  if (it.repeat) {
    const t = track(it, day);
    meta = `↻ ${repeatText(it.repeat, it.date)}${t.streak >= 2 ? ` · ${t.streak} in a row` : ''} · ${regionName(it.region)}`;
  }
  return `<div class="item ${it.done ? 'done' : ''} ${late ? 'late' : ''} ${it.repeat ? 'rpt' : ''} ${cls}" style="--rc:${esc(regionColor(it.region))}" data-id="${esc(it.id)}"${it.occ ? ` data-occ="${it.occ}"` : ''}>
    <button class="chk" type="button" data-act="done" aria-label="${it.done ? 'Mark not done' : 'Mark done'}: ${esc(it.title)}">${CHECK}</button>
    <span class="ico" title="${esc(ICONS[iconFor(it)][0])}">${iconSvg(iconFor(it))}</span>
    <div class="mid"><button class="grow" type="button" data-act="edit"><div class="ttl">${flag ? `<span class="qtag t-next">${esc(flag)}</span>` : ''}${tag ? `<span class="qtag t-${esc(it.type)}">${esc(TAG[it.type] || TYPES[it.type])}</span>` : ''}${esc(it.title)}</div><div class="meta">${esc(meta)}</div></button>${placeLink(it.place, it.geo)}</div>
    ${linkButtons(it.links)}<div class="when">${esc(whenText ?? when)}${move ? `<button type="button" class="mv" data-act="qmenu" aria-label="Reschedule ${esc(it.title)}">Move</button>` : ''}</div></div>`;
}
const empty = t => `<div class="empty">${esc(t)}</div>`;
const TAG = { main: 'Main', side: 'Side', event: 'Event', reminder: 'Reminder' };
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
// Minutes into the game day: after midnight but before the day ends counts as late evening.
function nowMins(day) {
  const n = now();
  return n.getHours() * 60 + n.getMinutes() + (dayKey(n) === day ? 0 : 24 * 60);
}

// Today as one timeline: overdue first, then everything with a time in order
// (with a "now" line and the next thing flagged), then the things with no time.
function renderTimeline(day, items) {
  const mins = nowMins(day);
  const late = items.filter(i => isOverdue(i, day));
  const timed = items.filter(i => !late.includes(i) && i.time).sort(byTime);
  const anytime = items.filter(i => !late.includes(i) && !i.time)
    .sort((a, b) => (a.done - b.done) || ((a.type !== 'main') - (b.type !== 'main')));
  const next = timed.find(i => !i.done && toMin(i.time) >= mins - 5);
  const slot = (t, i, o = {}) => `<div class="tl-row ${o.cls || ''}"><div class="tl-t">${t}</div>${itemRow(i, { tag: true, ...o.row })}</div>`;
  let html = '';
  if (late.length) html += `<div class="dayhd warn">Still to do · missed earlier</div>` + late.map(i => slot(i.date === addDays(day, -1) ? 'Yest.' : esc(dowName(i.date)), i, { cls: 'late', row: { whenText: `Was ${i.date === addDays(day, -1) ? 'yesterday' : dowName(i.date)}`, move: true } })).join('');
  if (timed.length) {
    let nowShown = false;
    const nowLine = () => `<div class="tl-now" role="separator"><span>Now · ${esc(fmtTime(`${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`))}</span></div>`;
    for (const i of timed) {
      const m = toMin(i.time);
      if (!nowShown && (i === next || m >= mins)) { html += nowLine(); nowShown = true; }
      const isNext = i === next;
      html += slot(esc(fmtTime(i.time).replace(' ', '\u00a0')), i, isNext
        ? { cls: 'next', row: { cls: 'nx', whenText: untilText(m - mins), flag: 'Next' } }
        : !i.done && m < mins - 5
          ? { cls: 'past', row: { whenText: i.type === 'event' ? '' : `${agoText(mins - m)} late`, move: i.type !== 'event' && !i.repeat } }
          : { row: { whenText: i.done ? 'Done' : '' } });
    }
    if (!nowShown) html += nowLine();
  }
  if (anytime.length) html += `<div class="dayhd">Anytime today</div>` + anytime.map(i => slot('', i, { row: { whenText: i.done ? 'Done' : '' } })).join('');
  return html || empty('Nothing on today. Add something above.');
}

// ---------- STAT ----------
function renderStat() {
  inbox.refresh();
  const day = tday(), s = state.stats, set = state.settings;
  $('stat-date').textContent = `${fmtDay(day)} · day ends ${fmtHour(set.dayEnd)}`;

  const bonusId = state.bonus?.day === day ? state.bonus.itemId : null;
  const todays = itemsOn(state, day);
  const mains = [...state.items.filter(i => i.type === 'main' && !i.repeat && ((!i.done && i.date && i.date <= day) || i.doneDay === day && i.date && i.date <= day)),
    ...todays.filter(i => i.repeat && i.type === 'main')].sort(byTime);
  const done = mains.filter(i => i.done).length;
  $('main-head').textContent = 'Today · by time';
  $('main-sub').textContent = mains.length ? `${done} of ${mains.length} main quests done` : '';
  const pct = mains.length ? done / mains.length : 0;
  $('ring').innerHTML = `<svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="18" class="bg"/><circle cx="22" cy="22" r="18" class="fg" style="stroke-dashoffset:${(113.1 * (1 - pct)).toFixed(1)}"/></svg><b>${mains.length ? Math.round(pct * 100) + '%' : '—'}</b>`;
  $('ring').title = `${done} of ${mains.length} main quests done today`;
  const next = state.items.filter(i => i.type === 'main' && !i.repeat && !i.done && i.date > day).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
  const daySides = todays.filter(i => i.type === 'side' && i.id !== (state.bonus?.accepted ? bonusId : null));
  const dayOthers = todays.filter(i => i.type === 'event' || i.type === 'reminder');
  const lateOthers = state.items.filter(i => i.type !== 'main' && isOverdue(i, day));
  const bonus = state.bonus?.accepted && bonusId && state.items.find(i => i.id === bonusId && (!i.done || i.doneDay === day));
  ui.bonusId = bonus ? bonus.id : null;
  $('main-list').innerHTML = renderTimeline(day, [...mains, ...daySides, ...dayOthers, ...lateOthers, ...(bonus && !daySides.includes(bonus) ? [bonus] : [])]) +
    (next ? `<div class="meta">Next main quest: ${esc(next.title)} · ${esc(fmtDay(next.date))}</div>` : '');

  // coming up: grouped by day so a whole week fits in one glance
  const soon = state.items.filter(i => !i.repeat && !i.done && i.type !== 'review' && i.date > day && i.date <= addDays(day, 7))
    .sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const SOON_MAX = 16;
  let html = '', last = '';
  for (const i of soon.slice(0, SOON_MAX)) {
    if (i.date !== last) { last = i.date; html += `<div class="dayhd">${esc(i.date === addDays(day, 1) ? 'Tomorrow' : fmtDay(i.date))}</div>`; }
    html += itemRow(i);
  }
  $('soon-count').textContent = soon.length ? `${soon.length} item${soon.length === 1 ? '' : 's'}` : '';
  $('soon-list').innerHTML = soon.length ? html + (soon.length > SOON_MAX ? `<a class="meta" href="#cal">+${soon.length - SOON_MAX} more on the calendar</a>` : '')
    : empty('Nothing scheduled in the next 7 days.');

  // side quests, and anything else with no day (today's dated ones are already in the timeline)
  const sides = state.items.filter(i => i.type !== 'review' && !i.repeat && !i.done && (!i.date || (i.type === 'side' && i.date > day)) && i.id !== (state.bonus?.accepted ? bonusId : null))
    .sort((a, b) => (a.type !== 'main') - (b.type !== 'main'));
  const openSides = sides.filter(i => !i.done).length;
  const SIDE_MAX = ui.allSides ? Infinity : 8;
  $('side-count').textContent = openSides ? `${openSides} open` : '';
  $('side-list').innerHTML = sides.length ? sides.slice(0, SIDE_MAX).map(i => itemRow(i, { showDate: true })).join('') + (sides.length > 8 ? `<button type="button" class="btn sm" data-act="all-sides">${ui.allSides ? 'Show fewer' : `Show ${sides.length - 8} more`}</button>` : '') : empty('No side quests. Things without a deadline land here.');

  renderDoneToday(day);
  renderRegionWeek(day);
  renderGlance({ day, todays, mains, done, soon, openSides });
}

// The strip of tiles at the top of Today: what's next and the counts that matter.
function agoText(mins) {
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return `${h}h${m ? ` ${m}m` : ''}`;
}
function untilText(mins) {
  if (mins < 1) return 'now';
  if (mins < 60) return `in ${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return `in ${h}h${m ? ` ${m}m` : ''}`;
}
function renderGlance({ day, todays, mains, done, soon, openSides }) {
  const mins = nowMins(day);
  const nextToday = todays.filter(i => !i.done && i.time && toMin(i.time) >= mins - 5).sort(byTime)[0];
  let up;
  if (nextToday) up = { t: `${TAG[nextToday.type] || ''} · ${nextToday.title}`, s: `${fmtTime(nextToday.time)} · ${untilText(toMin(nextToday.time) - mins)}`, id: nextToday.id, rc: regionColor(nextToday.region) };
  else if (soon[0]) up = { t: soon[0].title, s: `${soon[0].date === addDays(day, 1) ? 'Tomorrow' : fmtDay(soon[0].date)}${soon[0].time ? ' · ' + fmtTime(soon[0].time) : ''}`, id: soon[0].id, rc: regionColor(soon[0].region) };
  else up = { t: 'Nothing scheduled', s: 'Clear for now', id: '', rc: 'var(--c3)' };

  const overdue = state.items.filter(i => isOverdue(i, day)).length;
  const left = mains.length - done;
  const doneToday = doneOn(day).length;
  const wkMain = soon.filter(i => i.type === 'main').length;
  const tile = (go, key, num, label, sub = '', cls = '') => `<button type="button" class="gt ${cls}" data-act="glance" data-go="${go}"><span class="gt-k">${esc(key)}</span><b>${num}</b><span class="gt-s">${esc(label)}</span>${sub ? `<span class="gt-x">${esc(sub)}</span>` : ''}</button>`;
  const pct = mains.length ? Math.round(100 * done / mains.length) : 0;
  $('glance').innerHTML =
    `<button type="button" class="gt up" data-act="glance" data-go="${up.id ? 'item:' + esc(up.id) : 'cal'}" style="--rc:${esc(up.rc)}"><span class="gt-k">Up next</span><span class="up-t">${esc(up.t)}</span><span class="gt-s">${esc(up.s)}</span></button>` +
    `<button type="button" class="gt" data-act="glance" data-go="main-wrap"><span class="gt-k">Main quests</span><b>${done}<small>/${mains.length}</small></b><span class="gt-s">${mains.length ? (left ? `${left} left` : 'All done') : 'None today'}</span><span class="bar thin"><i style="width:${pct}%"></i></span></button>` +
    tile('main-wrap', 'Overdue', overdue, overdue ? 'Needs a new date' : 'All caught up', '', overdue ? 'warn' : '') +
    tile('soon-wrap', 'Next 7 days', soon.length, `${wkMain} main quest${wkMain === 1 ? '' : 's'}`) +
    tile('side-wrap', 'Side quests', openSides, 'Open, no deadline') +
    tile('done-wrap', 'Done today', doneToday, doneToday ? 'Nice work' : 'Nothing yet', '', 'd-tile');
}


// ---------- HUD: the game layer, all in the header ----------
const HUD_ICO = {
  hap: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 14c1 1.6 2.4 2.4 4 2.4s3-.8 4-2.4M9 9.5v.5M15 9.5v.5"/></svg>',
  thr: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/></svg>',
  scrip: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z"/></svg>',
};
function renderHud(day) {
  const s = state.stats, set = state.settings, lv = levelInfo(s.xp);
  const canFort = s.threat > 0;
  let html = `<div class="hud-row hud-stats">
    <div class="hp lvl" title="${esc(`${lv.into} of ${lv.need} XP to level ${lv.level + 1}`)}"><span class="rk">${esc(rankFor(lv.level))}</span><span class="lv">Lv ${lv.level}</span><span class="xpbar" aria-hidden="true"><i style="width:${lv.pct}%"></i></span><span class="xp">${lv.into}/${lv.need} XP</span></div>
    <div class="hp hap ${s.happiness < 30 ? 'low' : ''}" title="${esc(`Happiness ${s.happiness} of 100. A miss now costs -${missCost(s.missStreak)}`)}">${HUD_ICO.hap}<b>${s.happiness}</b><small>happy</small></div>
    <div class="hp thr ${s.threat >= 60 ? 'alarm' : ''}" title="${esc(`Threat ${s.threat} of 100. A raid hits at 100`)}">${HUD_ICO.thr}<b>${s.threat}</b><small>threat</small>${canFort ? `<button type="button" class="hp-btn" data-act="fortify" ${s.scrip < RULES.fortifyCost ? 'disabled' : ''} title="${esc(`Spend ${RULES.fortifyCost} scrip to drop threat by ${RULES.fortifyAmount}`)}">Fortify −${RULES.fortifyAmount}</button>` : ''}</div>
    <div class="hp scrip" title="Scrip pays for fortifying">${HUD_ICO.scrip}<b>${s.scrip}</b><small>scrip</small></div>
  </div>`;
  const perks = state.habits.map(h => {
    const n = Math.min(h.days.length, RULES.perkDays), on = h.days.includes(day);
    return `<div class="hp perk ${on ? 'on' : ''} ${h.earned ? 'earned' : ''}" data-hid="${esc(h.id)}" style="--p:${Math.round(100 * n / RULES.perkDays)}%">
      <button type="button" class="pk-chk" data-act="habit" aria-label="${esc(`${on ? 'Undo today' : 'Done today'}: ${h.name}`)}">${CHECK}</button>
      <button type="button" class="pk-n" data-act="habit-edit" title="${esc(`${h.name} · ${n} of ${RULES.perkDays} days`)}">${esc(h.perk)}${h.earned ? ' ★' : ''}<small>${n}/${RULES.perkDays}</small></button></div>`;
  }).join('');
  const bonusId = state.bonus?.day === day ? state.bonus.itemId : null;
  const b = bonusId && !state.bonus.accepted && state.items.find(i => i.id === bonusId);
  html += `<div class="hud-row hud-perks"><span class="hud-k">Perks</span>${perks}<button type="button" class="hp add" data-act="new-perk" aria-label="New perk">+</button>${b ? `<div class="hp bonus" title="${esc(`Bonus quest, leaves at ${fmtHour(set.dayEnd)}`)}">${HUD_ICO.star}<span class="bn-t"><small>Bonus · +${RULES.reward.bonus.xp} XP</small>${esc(b.title)}</span><button type="button" class="hp-btn" data-act="accept">Accept</button></div>` : ''}</div>`;
  $('hud').innerHTML = html;
}

// What got finished today, newest first: one-offs and today's repeats.
function doneOn(day) {
  const one = state.items.filter(i => !i.repeat && i.done && i.doneDay === day).map(i => ({ it: i, at: i.doneAt || 0 }));
  const rep = state.items.filter(i => i.repeat && i.hits?.[day]).map(i => ({ it: instance(i, day), at: i.hits[day].at || 0 }));
  return [...one, ...rep].sort((a, b) => b.at - a.at);
}
function renderDoneToday(day) {
  const list = doneOn(day), hab = state.habits.filter(h => h.days.includes(day));
  $('done-count').textContent = list.length + hab.length ? `${list.length + hab.length} done` : '';
  const t = at => at ? new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  $('done-list').innerHTML = list.length || hab.length
    ? list.slice(0, 10).map(({ it, at }) => `<div class="dn" data-id="${esc(it.id)}"${it.occ ? ` data-occ="${it.occ}"` : ''} style="--rc:${esc(regionColor(it.region))}"><i aria-hidden="true">${CHECK}</i><span>${esc(it.title)}</span><em>${esc(t(at))}</em></div>`).join('')
      + hab.map(h => `<div class="dn hb"><i aria-hidden="true">${CHECK}</i><span>${esc(h.name)} <small>· ${esc(h.perk)}</small></span><em>perk</em></div>`).join('')
      + (list.length > 10 ? `<div class="meta">+${list.length - 10} more</div>` : '')
    : empty('Nothing finished yet today.');
}
// How each region is doing this week: done out of everything scheduled.
function renderRegionWeek(day) {
  const ws = weekStart(day), by = {};
  for (let k = 0; k < 7; k++) for (const i of itemsOn(state, addDays(ws, k))) {
    const r = by[i.region] ||= { n: 0, d: 0 }; r.n++; if (i.done) r.d++;
  }
  const rows = state.settings.regions.filter(r => by[r.id]).map(r => ({ ...r, ...by[r.id] })).sort((a, b) => b.n - a.n);
  $('reg-bars').innerHTML = rows.length ? rows.map(r => `<div class="rb" style="--rc:${esc(r.color)}"><span class="rb-n">${esc(r.name)}</span><span class="rb-bar"><i style="width:${Math.round(100 * r.d / r.n)}%"></i></span><span class="rb-c">${r.d}/${r.n}</span></div>`).join('')
    : empty('Nothing scheduled this week yet.');
}

// ---------- quick menu: right-click or long-press anything ----------
const pad2 = n => String(n).padStart(2, '0');
const hm = m => `${pad2(Math.floor(m / 60) % 24)}:${pad2(m % 60)}`;
function moveChoices(it) {
  const day = tday(), mins = nowMins(day);
  const later = Math.min(Math.ceil((mins + 60) / 15) * 15, 23 * 60 + 45);
  const sat = (() => { let d = addDays(day, 1); while (fromKey(d).getDay() !== 6) d = addDays(d, 1); return d; })();
  const base = it.date && it.date > day ? it.date : day;
  const out = [];
  if (mins < 23 * 60) out.push(['Later today', day, hm(later), fmtTime(hm(later))]);
  if (mins < 19 * 60) out.push(['Tonight', day, '19:00', '7:00 PM']);
  out.push(['Tomorrow', addDays(day, 1), undefined, dowName(addDays(day, 1))]);
  out.push(['Weekend', sat, undefined, fmtDay(sat)]);
  out.push(['Next week', addDays(base, 7), undefined, fmtDay(addDays(base, 7))]);
  if (it.type === 'side' && it.date) out.push(['No date', '', '', 'Side quest list']);
  return out;
}
let qm = null;
function closeQuick() { if (!qm) return; const el = qm.el; qm = null; el.classList.add('out'); setTimeout(() => el.remove(), 160); }
function openQuick(it, x, y, { focusMove = false, touch = false } = {}) {
  closeQuick();
  const day = tday(), rpt = !!it.repeat;
  const el = document.createElement('div');
  el.className = 'qm'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', `Quick edit: ${it.title}`);
  const late = isOverdue(it, day);
  const types = ['main', 'side', 'event', 'reminder'];
  el.innerHTML = `<div class="qm-in">
    <div class="qm-hd" style="--rc:${esc(regionColor(it.region))}"><input class="qm-title" value="${esc(it.title)}" aria-label="Title" autocomplete="off"><button type="button" class="qm-x" data-q="close" aria-label="Close">×</button></div>
    ${late ? `<div class="qm-late">Missed ${esc(fmtDay(it.date))}. Still on your list. Pick a new time or just finish it.</div>` : ''}
    <div class="qm-seg" role="radiogroup" aria-label="Type">${types.map(t => `<button type="button" role="radio" aria-checked="${it.type === t}" class="${it.type === t ? 'on' : ''}" data-q="type" data-v="${t}">${TAG[t]}</button>`).join('')}</div>
    <div class="qm-when">${rpt ? `<span class="qm-rpt">↻ ${esc(repeatText(it.repeat, it.date))}</span>` : `<label><span>Day</span><input type="date" class="qm-date" value="${esc(it.date || '')}"></label>`}<label><span>Time</span><input type="time" class="qm-time" value="${esc(it.time || '')}"></label></div>
    ${rpt ? '' : `<div class="qm-k">Move to</div><div class="qm-move">${moveChoices(it).map(([l, d, t, sub], k) => `<button type="button" data-q="move" data-k="${k}"><b>${esc(l)}</b><small>${esc(sub)}</small></button>`).join('')}</div>`}
    <div class="qm-k">Region</div>
    <div class="qm-reg">${state.settings.regions.map(r => `<button type="button" class="${r.id === it.region ? 'on' : ''}" data-q="region" data-v="${esc(r.id)}" style="--rc:${esc(r.color)}"><i></i>${esc(r.name)}</button>`).join('')}</div>
    <div class="qm-acts">
      <button type="button" class="btn pri" data-q="done">${it.done && !rpt ? 'Mark not done' : 'Done'}</button>
      <button type="button" class="btn" data-q="full">Details…</button>
      <button type="button" class="btn" data-q="dup">Copy</button>
      <button type="button" class="btn qm-del" data-q="del">Delete</button>
    </div></div>`;
  document.body.append(el);
  const choices = rpt ? [] : moveChoices(it);
  qm = { el, id: it.id };
  // place it: a bottom sheet on phones, next to the pointer on bigger screens
  const sheetMode = matchMedia('(max-width:640px)').matches;
  el.classList.toggle('sheet', sheetMode);
  if (!sheetMode) {
    const r = { width: el.offsetWidth, height: el.offsetHeight }, W = innerWidth, H = innerHeight;
    el.style.left = Math.max(10, Math.min(x, W - r.width - 10)) + 'px';
    el.style.top = Math.max(10, Math.min(y, H - r.height - 10)) + 'px';
    el.style.transformOrigin = `${x < W - r.width ? 'left' : 'right'} ${y < H - r.height ? 'top' : 'bottom'}`;
  }
  requestAnimationFrame(() => el.classList.add('on'));
  // after a long-press the finger is still down: ignore it lifting off over the menu
  if (touch) { el.style.pointerEvents = 'none'; setTimeout(() => { el.style.pointerEvents = ''; }, 450); }
  const cur = () => state.items.find(i => i.id === qm?.id);
  const save = (msg = 'Saved') => { commit(msg); };
  const title = el.querySelector('.qm-title');
  title.addEventListener('change', () => { const i = cur(), v = title.value.trim(); if (i && v && v !== i.title) { i.title = v; save(); } });
  title.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); closeQuick(); } });
  el.querySelector('.qm-date')?.addEventListener('change', e => { const i = cur(); if (i) { reschedule(i, e.target.value || '', undefined, tday()); pickBonus(state, tday()); save(e.target.value ? `Moved to ${fmtDay(e.target.value)}` : 'Date cleared'); } });
  el.querySelector('.qm-time').addEventListener('change', e => { const i = cur(); if (i) { reschedule(i, undefined, e.target.value || '', tday()); save(e.target.value ? `Time set to ${fmtTime(e.target.value)}` : 'Time cleared'); } });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-q]'); if (!b) return;
    const i = cur(); if (!i) return closeQuick();
    switch (b.dataset.q) {
      case 'close': closeQuick(); break;
      case 'type':
        i.type = b.dataset.v; pickBonus(state, tday()); save(`Now a ${TYPES[i.type].toLowerCase()}`);
        el.querySelectorAll('[data-q=type]').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
        break;
      case 'region':
        i.region = b.dataset.v; save(`Moved to ${regionName(i.region)}`);
        el.querySelectorAll('[data-q=region]').forEach(x => x.classList.toggle('on', x === b));
        el.querySelector('.qm-hd').style.setProperty('--rc', regionColor(i.region));
        break;
      case 'move': {
        const [label, d, t] = choices[+b.dataset.k];
        reschedule(i, d, t, tday()); if (!d && i.type === 'side') i.time = '';
        pickBonus(state, tday()); blip(); closeQuick();
        commit(`${i.title}: ${label.toLowerCase()}${d ? `, ${fmtDay(d)}` : ''}${i.time ? ` at ${fmtTime(i.time)}` : ''}`);
        break;
      }
      case 'done': {
        const row = document.querySelector(`.screen.on [data-id="${CSS.escape(i.id)}"] [data-act=done]`);
        closeQuick();
        if (row) row.click(); else { const r = complete(state, i.id, now(), null); blip(!!r); commit(r ? rewardText(r) : 'Marked not done'); }
        break;
      }
      case 'full': closeQuick(); { const r = document.querySelector(`.screen.on [data-id="${CSS.escape(i.id)}"] [data-act=edit]`); if (r) r.click(); else openEdit(i); } break;
      case 'dup': {
        const c = JSON.parse(JSON.stringify(i));
        Object.assign(c, { id: uid(), created: Date.now(), done: false, doneDay: null, doneAt: null, reward: null, penalized: null, title: i.title + ' (copy)' });
        if (c.repeat) c.hits = {};
        state.items.push(c); closeQuick(); commit('Duplicated');
        break;
      }
      case 'del':
        closeQuick(); state.items = state.items.filter(x => x !== i); commit(`Deleted ${i.title}`);
        break;
    }
  });
  if (focusMove) el.querySelector('.qm-move button')?.focus({ preventScroll: true });
  else if (!sheetMode && !touch) title.focus({ preventScroll: true });
}
const quickTarget = t => {
  const row = t.closest('.screen [data-id]');
  if (!row || t.closest('.qm')) return null;
  const it = state.items.find(i => i.id === row.dataset.id);
  return it && it.type !== 'review' ? it : null;
};
document.addEventListener('contextmenu', e => {
  if (e.target.closest('input,textarea,select,a[href^=http]')) return;
  const perk = e.target.closest('.hud [data-hid]');
  if (perk) { e.preventDefault(); habitSheet(state.habits.find(h => h.id === perk.dataset.hid)); return; }
  const it = quickTarget(e.target);
  if (!it) return;
  e.preventDefault();
  if (Date.now() - (lp.fired || 0) < 700) return; // the long-press already opened it
  openQuick(it, e.clientX, e.clientY);
});
// Long-press on touch: hold still for about half a second.
const lp = { t: 0, x: 0, y: 0, fired: 0 };
document.addEventListener('pointerdown', e => {
  if (qm && !e.target.closest('.qm')) closeQuick();
  if (e.pointerType === 'mouse') return;
  const it = quickTarget(e.target), perk = e.target.closest('.hud [data-hid]');
  if (!it && !perk) return;
  lp.x = e.clientX; lp.y = e.clientY; clearTimeout(lp.t);
  const host = e.target.closest('[data-id],[data-hid]');
  host.classList.add('pressing');
  lp.host = host;
  lp.t = setTimeout(() => {
    host.classList.remove('pressing');
    lp.fired = Date.now(); buzz(12);
    const block = ev => { ev.stopPropagation(); ev.preventDefault(); };
    document.addEventListener('click', block, { capture: true, once: true }); setTimeout(() => document.removeEventListener('click', block, { capture: true }), 500);
    if (perk) habitSheet(state.habits.find(h => h.id === perk.dataset.hid));
    else openQuick(it, lp.x, lp.y, { touch: true });
  }, 480);
});
const lpCancel = () => { clearTimeout(lp.t); lp.host?.classList.remove('pressing'); lp.host = null; };
document.addEventListener('pointermove', e => { if (lp.host && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) lpCancel(); });
document.addEventListener('pointerup', lpCancel);
document.addEventListener('pointercancel', lpCancel);
addEventListener('scroll', lpCancel, { passive: true });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && qm) { e.preventDefault(); closeQuick(); } });

// ---------- quick add (Today) ----------
// What you type is sorted live into chips. Each chip opens a small picker; a
// change you make there sticks to that item while you keep typing.
let qaFix = [];
function qaItems() {
  const v = $('qa').value.trim();
  if (!v) return [];
  const items = sortInput(v, now());
  if (qaFix.length !== items.length) qaFix = items.map((_, i) => qaFix[i] || {});
  return items.map((p, i) => {
    const f = qaFix[i], o = { ...p, ...f };
    if ('repeat' in f && f.repeat && !occursOn(f.repeat, o.date || tday(), o.date || tday())) o.date = o.date || tday();
    if (o.repeat && !o.date) o.date = tday();
    return o;
  });
}
function quickPreview() {
  const out = $('qa-chips'), items = qaItems();
  if (!items.length) { out.innerHTML = ''; qaFix = []; closePop(); return; }
  const chip = (i, field, label, cls = 'ghost', style = '') => `<button type="button" class="chip ${cls}" data-qa="${i}" data-f="${field}" ${style}>${esc(label)}<svg class="dd" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5l3 3 3-3"/></svg></button>`;
  out.innerHTML = items.map((p, i) => [
    items.length > 1 ? `<span class="qa-t">${esc(p.title)}</span>` : '',
    chip(i, 'type', TYPES[p.type], p.type === 'main' ? 'main' : 'kind'),
    chip(i, 'date', p.repeat ? '↻ ' + repeatText(p.repeat, p.date) : p.date ? (p.date === tday() ? 'Today' : fmtDay(p.date)) : '+ Day'),
    chip(i, 'time', p.time ? fmtTime(p.time) : '+ Time'),
    chip(i, 'region', p.region ? regionName(p.region) : '+ Region', 'reg', p.region ? `style="--rc:${esc(regionColor(p.region))}"` : ''),
    chip(i, 'place', p.place ? p.place : '+ Place'),
  ].join('')).join('<span class="sep">+</span>');
}
// Typed places get real coordinates in the background when a close match is found.
function closePop() { $('qa-pop')?.remove(); }
function openPop(chipEl) {
  closePop();
  const i = +chipEl.dataset.qa, f = chipEl.dataset.f, p = qaItems()[i];
  if (!p) return;
  const pop = document.createElement('div');
  pop.id = 'qa-pop'; pop.className = 'qpop';
  const sel = (opts, cur) => opts.map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const body = {
    type: `<label class="f"><span class="lbl">Type</span><select data-k="type">${sel(Object.entries(TYPES), p.type)}</select></label>`,
    date: `<label class="f"><span class="lbl">Day</span><input type="date" data-k="date" value="${esc(p.date || '')}"></label>
      <div class="pop-quick">${[['Today', tday()], ['Tomorrow', addDays(tday(), 1)], ['No day', '']].map(([t, v]) => `<button type="button" class="btn" data-set-date="${v}">${t}</button>`).join('')}</div>
      <label class="f"><span class="lbl">Repeat</span><select data-k="repeat">${sel([['none', 'Does not repeat'], ['day', 'Every day'], ['weekdays', 'Weekdays'], ['week', 'Every week'], ['week2', 'Every other week'], ['month', 'Every month'], ['year', 'Every year']].concat(p.repeat && presetOf(p.repeat) === 'custom' ? [['custom', repeatText(p.repeat, p.date)]] : []), presetOf(p.repeat))}</select></label>`,
    time: `<label class="f"><span class="lbl">Time</span><input type="time" data-k="time" value="${esc(p.time || '')}"></label>
      <div class="pop-quick">${[['9 AM', '09:00'], ['Noon', '12:00'], ['5 PM', '17:00'], ['7 PM', '19:00'], ['No time', '']].map(([t, v]) => `<button type="button" class="btn" data-set-time="${v}">${t}</button>`).join('')}</div>`,
    region: `<div class="lbl">Region</div><div class="pop-regs">${state.settings.regions.map(r => `<button type="button" class="btn reg-pick ${r.id === p.region ? 'on' : ''}" style="--rc:${esc(r.color)}" data-set-region="${esc(r.id)}">${esc(r.name)}</button>`).join('')}</div>`,
    place: `<label class="f"><span class="lbl">Place</span><input type="text" data-k="place" id="qa-place" value="${esc(p.place || '')}" placeholder="Place name, or paste an Apple Maps link" autocomplete="off"></label>
      <div id="qa-maps">${placeLink(p.place, p.geo)}</div>`,
  }[f];
  pop.innerHTML = body + `<div class="pop-foot"><button type="button" class="btn pri" data-pop-done>Done</button></div>`;
  $('qa-chips').after(pop);
  const fix = qaFix[i];
  const update = () => { quickPreview(); const again = $('qa-chips').querySelector(`[data-qa="${i}"][data-f="${f}"]`); again?.classList.add('flash'); };
  pop.addEventListener('change', e => {
    const k = e.target.dataset.k; if (!k || k === 'place') return;
    let v = e.target.value;
    if (k === 'repeat') v = v === 'none' ? null : v === 'custom' ? p.repeat : cleanRule(PRESETS[v], p.date || tday());
    fix[k] = v === '' ? null : v;
    update();
  });
  if ($('qa-place')) attachPlaceBox($('qa-place'), ({ name, geo }, typing) => {
    if (geo === undefined) geo = name ? fix.geo || p.geo || null : null;
    fix.place = name; fix.geo = geo; update();
    $('qa-maps').innerHTML = placeLink(name, geo);
    if (!typing) { closePop(); $('qa').focus(); }
  });
  pop.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if ('setDate' in b.dataset) { fix.date = b.dataset.setDate || null; if (!fix.date) fix.repeat = null; update(); closePop(); $('qa').focus(); }
    else if ('setTime' in b.dataset) { fix.time = b.dataset.setTime || null; update(); closePop(); $('qa').focus(); }
    else if ('setRegion' in b.dataset) { fix.region = b.dataset.setRegion; update(); closePop(); $('qa').focus(); }
    else if ('popDone' in b.dataset) { closePop(); $('qa').focus(); }
  });
  pop.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input') && !e.defaultPrevented) { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); closePop(); $('qa').focus(); } });
  pop.querySelector('input,select')?.focus();
}
$('qa-chips').addEventListener('click', e => { const c = e.target.closest('[data-qa]'); if (c) { e.stopPropagation(); $('qa-pop') && $('qa-pop').dataset.for === c.dataset.qa + c.dataset.f ? closePop() : (openPop(c), $('qa-pop') && ($('qa-pop').dataset.for = c.dataset.qa + c.dataset.f)); } });
document.addEventListener('pointerdown', e => { if ($('qa-pop') && !e.target.closest('#qa-pop,[data-qa]')) closePop(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('qa-pop')) { closePop(); $('qa').focus(); } });
function quickAdd() {
  const items = qaItems();
  if (!items.length) return;
  const added = [];
  for (const d of items) added.push({ id: uid(), title: d.title, type: d.type === 'review' ? 'side' : d.type, region: d.region, date: d.date, time: d.time, notes: '', done: false, created: Date.now(), ...(d.place ? { place: d.place, ...(d.geo ? { geo: d.geo } : {}) } : {}), ...(d.repeat ? { repeat: d.repeat, hits: {} } : {}) });
  state.items.push(...added);
  $('qa').value = ''; qaFix = []; closePop(); quickPreview();
  pickBonus(state, tday());
  blip();
  const r = $('qa').getBoundingClientRect();
  burst(r.left + r.width / 2, r.top, items.length > 1 ? `${items.length} filed` : 'Filed');
  const f = filedMsg(added); commit(f.msg, { go: f.go });
}

// ---------- ADD ----------
let capFiles = [];
function renderCapFiles() { $('cap-files').innerHTML = fileChips(capFiles); $('cap-files').classList.toggle('hide', !capFiles.length); }
function capOpts() {
  return { type: $('co-type').value, region: $('co-region').value, date: $('co-date').value, time: $('co-time').value, alert: $('co-alert').value, place: $('co-place').value.trim(), links: parseLinks($('co-links').value) };
}
function resetCapOpts() { for (const id of ['co-type', 'co-region', 'co-date', 'co-time', 'co-alert', 'co-place', 'co-links']) $(id).value = ''; }
function renderCapSummary() {
  const o = capOpts(), n = [o.type, o.region, o.date, o.time, o.alert, o.place].filter(Boolean).length + (o.links.length ? 1 : 0);
  $('cap-opts-sum').textContent = n ? `${n} set` : '';
}
function applyCap(ds) {
  const o = capOpts();
  for (const d of ds) {
    if (o.type) { d.type = o.type; d.flags = []; }
    if (o.region) { d.region = o.region; d.flags = []; }
    if (o.date) d.date = o.date;
    if (o.time) d.time = o.time;
    if (o.alert !== '') d.alert = o.alert === 'none' ? 'none' : +o.alert;
    if (o.place) d.place = o.place;
    if (o.links.length) d.links = o.links;
  }
  return ds;
}
function fillCapSelects() {
  if ($('co-type').options.length < 2) $('co-type').insertAdjacentHTML('beforeend', Object.entries(TYPES).filter(([k]) => k !== 'review').map(([k, v]) => `<option value="${k}">${v}</option>`).join(''));
  if ($('co-alert').options.length < 2) $('co-alert').innerHTML = `<option value="">Default</option><option value="none">No alert</option>` + notify.LEADS.map(([m, t]) => `<option value="${m}">${t}</option>`).join('');
  const r = $('co-region'), cur = r.value;
  r.innerHTML = '<option value="">Auto</option>' + state.settings.regions.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
  r.value = cur;
}
function renderAdd() {
  fillCapSelects(); renderCapFiles(); renderCapSummary();
  const w = $('drafts-wrap');
  w.classList.toggle('hide', !drafts.length);
  $('drafts-empty').classList.toggle('hide', !!drafts.length);
  $('drafts-head').textContent = `Sorted into ${drafts.length} item${drafts.length === 1 ? '' : 's'}`;
  $('drafts').innerHTML = drafts.map((d, i) => `<div class="box ${d.flags.length || d.type === 'review' ? 'hot' : ''}" data-draft="${i}">
      <div class="row"><button type="button" class="grow" data-act="draft-edit"><div class="ttl">${esc(d.title)}</div></button><span class="chip ${d.type === 'main' ? 'main' : ''}">${esc(TYPES[d.type])}</span></div>
      <div class="row meta"><span>${d.repeat ? '↻ ' + esc(repeatText(d.repeat, d.date)) + (d.time ? ' · ' + esc(fmtTime(d.time)) : '') : d.date ? esc(fmtDay(d.date)) + (d.time ? ' · ' + (d.type === 'main' ? 'due ' : '') + esc(fmtTime(d.time)) : ' · all day') : 'No deadline'}</span><span>${esc(regionName(d.region))}</span></div>
      ${d.flags.map(f => `<div class="flag">${esc(f)}</div>`).join('')}
      <div class="btns" style="margin-top:8px"><button type="button" class="btn" data-act="draft-edit" style="min-height:32px;padding:4px 10px">Edit</button><button type="button" class="btn" data-act="draft-drop" style="min-height:32px;padding:4px 10px">Remove</button></div>
    </div>`).join('');
  const rev = state.items.filter(i => i.type === 'review');
  $('review-count').textContent = rev.length ? `${rev.length}` : '';
  $('review-list').innerHTML = rev.length ? rev.map(i => itemRow(i)).join('') : empty('Nothing to review. Anything the sorter can’t place shows up here.');
}

// ---------- CAL ----------
function renderCal() {
  const day = tday();
  ui.calSel ||= day;
  const sel = ui.calSel, d = fromKey(sel);
  $('cal-title').textContent = `${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}`;
  $('v-week').classList.toggle('on', ui.calView === 'week');
  $('v-month').classList.toggle('on', ui.calView === 'month');
  const count = k => itemsOn(state, k).length;
  let days;
  if (ui.calView === 'week') {
    const ws = weekStart(sel);
    days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  } else {
    const first = dayKey(new Date(d.getFullYear(), d.getMonth(), 1));
    const ws = weekStart(first);
    const last = dayKey(new Date(d.getFullYear(), d.getMonth() + 1, 0));
    days = []; for (let k = ws; k <= last || days.length % 7; k = addDays(k, 1)) days.push(k);
  }
  $('cal-grid').classList.toggle('wk', ui.calView === 'week');
  const evs = k => {
    const its = itemsOn(state, k).sort(byTime);
    const max = ui.calView === 'week' ? 12 : 3;
    return `<span class="evs">${its.slice(0, max).map(i => `<span class="${i.type === 'main' || i.type === 'side' ? 'q' : ''} ${i.done ? 'x' : ''}" style="--rc:${esc(regionColor(i.region))}">${i.time ? esc(fmtTime(i.time).replace(':00', '').replace(' ', '').toLowerCase()) + ' ' : ''}${esc(i.title)}</span>`).join('')}${its.length > max ? `<em>+${its.length - max} more</em>` : ''}</span>`;
  };
  const heads = ui.calView === 'month' ? ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => `<div class="lbl" style="text-align:center">${x}</div>`).join('') : '';
  $('cal-grid').innerHTML = heads + days.map(k => {
    const n = count(k), dd = fromKey(k);
    const out = ui.calView === 'month' && dd.getMonth() !== d.getMonth();
    return `<button type="button" class="day ${k === sel ? 'sel' : ''} ${k === day ? 'today' : ''} ${out ? 'out' : ''}" data-act="pick" data-day="${k}" aria-label="${esc(fmtDay(k))}, ${n} items">
      ${ui.calView === 'week' ? `<small>${dowName(k)}</small>` : ''}<b>${dd.getDate()}</b><div class="dots">${'<i></i>'.repeat(Math.min(n, 3))}</div>${evs(k)}</button>`;
  }).join('');
  const wk = weekStart(sel);
  const weekCount = [0, 1, 2, 3, 4, 5, 6].reduce((a, n) => a + count(addDays(wk, n)), 0);
  $('cal-sub').textContent = `${weekCount} items this week · ${remoteName() ? 'synced' : 'saved on this device'}`;
  const its = itemsOn(state, sel).sort(byTime);
  $('ag-head').textContent = `${fmtDay(sel)}`;
  $('ag-count').textContent = `${its.length} item${its.length === 1 ? '' : 's'}`;
  let html = its.map(i => `<div class="agenda"><div class="t">${i.time ? esc(fmtTime(i.time).replace(' ', '\u00a0')) : 'All day'}</div>${itemRow(i, { cls: (i.type === 'main' || i.type === 'side') ? 'q' : '' })}</div>`).join('');
  if (!its.length) html = empty('Nothing on this day.');
  if (sel === day) html += `<div class="agenda" style="align-items:center"><div class="t" style="padding:0">${esc(fmtHour(state.settings.dayEnd))}</div><div class="endline">Day ends · unfinished main quests cost happiness</div></div>`;
  $('agenda').innerHTML = html;
}

// ---------- DATA ----------
function renderData() {
  renderHud(tday());
  const r = weekReport(state, now());
  $('rep-sub').textContent = `Week of ${fmtDay(r.start)} · ${r.day === r.days[6] ? 'filed today' : 'in progress'}`;
  const known = r.happy.filter(v => v != null);
  const first = r.before ?? known[0];
  $('rep-range').textContent = known.length ? `${first} → ${state.stats.happiness}` : '';
  $('rep-bars').innerHTML = r.happy.map((v, i) => `<div><i class="${v == null ? 'none' : r.days[i] === r.day ? 'now' : ''}" style="height:${v == null ? 6 : Math.max(4, Math.round(v * 0.78))}px" title="${v ?? ''}"></i>${'MTWTFSS'[i]}</div>`).join('');
  $('rep-main').textContent = `${r.mainsDone}/${r.mains}`;
  $('rep-xp').textContent = `+${r.xp}`;
  $('rep-thr').textContent = state.stats.threat;
  $('rep-regions').innerHTML = r.regions.map(g => {
    const note = g.pct == null ? '—' : g.pct >= 75 ? 'Strong' : g.pct >= 50 ? 'Steady' : 'Low';
    return `<div class="reg" style="--rc:${esc(g.color || '#8F978F')}"><span><i class="rdot"></i>${esc(g.name)}</span><div class="bar"><i style="width:${g.pct ?? 0}%"></i></div><em>${note}</em></div>`;
  }).join('');
  $('rep-note').textContent = weekNote(r);
  const day = r.day;
  const rows = [
    ...state.items.filter(i => i.repeat && i.date <= day).map(it => {
      const t = track(it, day);
      return { id: it.id, title: it.title, sub: repeatText(it.repeat, it.date), t,
        cells: grid(d => occursOn(it.repeat, it.date, d), d => !!it.hits?.[d], day, 12) };
    }),
    ...state.habits.map(h => {
      const set = new Set(h.days);
      let streak = 0; for (let d = set.has(day) ? day : addDays(day, -1); set.has(d); d = addDays(d, -1)) streak++;
      const last30 = h.days.filter(d => d > addDays(day, -30)).length;
      return { hid: h.id, title: h.perk, sub: `Habit: ${h.name} · ${Math.min(h.days.length, RULES.perkDays)}/${RULES.perkDays} toward the perk`, t: { streak, pct: null, n30: last30 },
        cells: grid(() => false, d => set.has(d), day, 12) };
    }),
  ];
  $('track-list').innerHTML = rows.length ? rows.map(x => `<div class="trk" ${x.id ? `data-id="${esc(x.id)}"` : ''}>
      <div class="row"><button type="button" class="grow" ${x.id ? 'data-act="edit"' : ''}><div class="ttl">${esc(x.title)}</div><div class="meta">${esc(x.sub)}</div></button>
      <div class="trk-n"><b>${x.t.streak}</b><span>in a row</span></div><div class="trk-n"><b>${x.t.pct != null ? x.t.pct + '%' : x.t.n30 ?? '—'}</b><span>${x.t.pct != null ? '30 days' : 'last 30'}</span></div></div>
      ${gridHtml(x.cells, `${x.title}: last 12 weeks`)}</div>`).join('')
    : empty('Nothing repeating yet. Type something like “gym every mon wed fri 6am” or “take out trash every other week”, or pick Repeat when you add an item.');
}

function weekNote(r) {
  const out = [];
  const known = r.happy.filter(v => v != null);
  const start = r.before ?? known[0];
  if (start != null && start !== state.stats.happiness) out.push(`Happiness is ${state.stats.happiness > start ? 'up' : 'down'} ${Math.abs(state.stats.happiness - start)} this week.`);
  if (r.misses.length) out.push(`You missed ${r.misses.length} main quest${r.misses.length > 1 ? 's' : ''}: ${r.misses.slice(0, 3).map(m => m.text.replace(/^Missed: /, '')).join(', ')}.`);
  else if (r.mains) out.push('No missed main quests so far this week.');
  const weak = r.regions.filter(g => g.total >= 2 && g.pct < 50).sort((a, b) => a.pct - b.pct)[0];
  if (weak) out.push(`${weak.name} is lagging: ${weak.done} of ${weak.total} done.`);
  if (state.stats.threat >= 60) out.push(`Threat is at ${state.stats.threat}. Clear main quests or fortify before it hits 100.`);
  const close = state.habits.filter(h => !h.earned).sort((a, b) => b.days.length - a.days.length)[0];
  if (close) out.push(`${close.perk} is at ${close.days.length}/${RULES.perkDays}.`);
  return out.join(' ') || 'Not much logged yet this week. Capture a few things and check them off to fill this in.';
}

// ---------- SETUP ----------
const THEMES = [
  ['field', 'Field manual', '#1B6B44', 'Light, clean, modern (default)', '#F2F0E9'],
  ['field-night', 'Night ops', '#5ED08F', 'Field manual, dark', '#0E1310'],
  ['field-desert', 'Desert', '#B4541A', 'Sand and rust', '#F4ECDF'],
  ['field-coast', 'Coast', '#1F5FBF', 'Cool blue and white', '#EDF2F6'],
  ['field-bunker', 'Bunker', '#F2C230', 'Navy and gold, dark', '#0D1526'],
  ['field-berry', 'Berry', '#B0306A', 'Soft pink and plum', '#F7F0F3'],
  ['field-moss', 'Moss', '#5A7D1E', 'Olive and lichen', '#EEF0E4'],
  ['green', 'Classic green', '#35ff85', 'The original terminal glow'],
  ['amber', 'Amber', '#ffb43a', 'Warm and easy at night'],
  ['ice', 'Ice blue', '#4cc9ff', 'Cool and calm'],
  ['paper', 'Paper white', '#eef3ee', 'Highest contrast'],
  ['magenta', 'Magenta', '#ff5fd2', 'Loud, fun, readable'],
];
const SETUP_SECS = [
  ['look', 'Look and feel', 'Color, scanlines, glow, sound'],
  ['alerts', 'Alerts and day', 'Reminders and when your day ends'],
  ['regions', 'Regions', 'Rename and recolor your areas'],
  ['sync', 'Sync and Claude', 'Devices, sign-in, Claude access'],
  ['calendar', 'Calendar', 'Export quests or import an .ics'],
  ['data', 'Your data', 'Back up, restore, reset'],
  ['rules', 'How scoring works', 'XP, scrip, threat and raids'],
];
const wide = () => matchMedia('(min-width:960px)').matches;
function renderSetupMenu() {
  const sec = ui.setupSec || (wide() ? 'look' : null);
  $('setup-main').classList.toggle('open', !!ui.setupSec);
  $('smenu').innerHTML = SETUP_SECS.map(([id, t, d]) => `<button type="button" class="sm-i ${id === sec ? 'on' : ''}" data-act="setup-sec" data-sec="${id}"${id === sec ? ' aria-current="true"' : ''}><span><b>${t}</b><small>${d}</small></span><i aria-hidden="true">›</i></button>`).join('');
  for (const e of document.querySelectorAll('#setup-main .sec')) e.classList.toggle('on', e.dataset.sec === sec);
  $('setup-sub').textContent = ui.setupSec ? SETUP_SECS.find(x => x[0] === ui.setupSec)[1] : 'Pick a section';
}
function renderSetup() {
  renderSetupMenu();
  const s = state.settings;
  $('themes').innerHTML = THEMES.map(([id, name, c, note, tbg]) => `<button type="button" class="theme ${s.theme === id ? 'on' : ''}" style="--tc:${c}${tbg ? `;--tbg:${tbg}` : ''}" data-act="theme" data-theme-id="${id}" aria-pressed="${s.theme === id}">
    <span class="sw"><i style="width:70%"></i><i style="background:none;border:1px solid ${c}"></i><i style="width:45%;opacity:.6"></i></span>
    <span style="flex:1"><span class="ttl" style="display:block">${name}</span><span class="meta">${note}</span></span>
    <span class="lbl" style="color:${c}">${s.theme === id ? 'Active' : ''}</span></button>`).join('');
  const pill = (id, on, txt) => { const b = $(id); b.textContent = txt ?? (on ? 'On' : 'Off'); b.classList.toggle('on', !!on); b.setAttribute('aria-pressed', !!on); };
  pill('t-scan', s.scanlines); pill('t-glow', s.glow !== 'off', s.glow[0].toUpperCase() + s.glow.slice(1)); pill('t-hap', s.haptics); pill('t-snd', s.sound);
  renderNotify();
  const end = $('t-end');
  if (!end.options.length) end.innerHTML = [0, 1, 2, 3, 4, 5, 6].map(h => `<option value="${h}">${fmtHour(h)}</option>`).join('');
  end.value = String(s.dayEnd);
  const reg = $('regions');
  if (!reg.contains(document.activeElement)) reg.innerHTML = s.regions.map(r => `<div class="regrow" style="--rc:${esc(r.color)}"><label class="f"><span class="meta" style="margin:0">${esc(r.label)}</span><input type="text" id="reg-${esc(r.id)}" data-reg="${esc(r.id)}" value="${esc(r.name)}" maxlength="24"></label>
    <div class="swatches" role="radiogroup" aria-label="${esc(r.name)} color">${REGION_COLORS.map(c => `<button type="button" class="sw-dot ${c === r.color ? 'on' : ''}" style="--dc:${c}" data-act="reg-color" data-reg="${esc(r.id)}" data-color="${c}" role="radio" aria-checked="${c === r.color}" aria-label="${c}"></button>`).join('')}</div></div>`).join('');
  renderClaude();
  $('save-note').textContent = remoteName() === 'claude' ? 'Saved to your Claude account, private to you, and on this device.' : remoteName() === 'firebase' ? 'Synced to your account and saved on this device.' : 'Saved in this browser on this device. Back up to move it elsewhere.';
  renderSync();
  renderGcal();
  const R = RULES.reward;
  $('rules-text').innerHTML = `Main quest: +${R.main.xp} XP, +${R.main.scrip} scrip, +${R.main.happy} happiness, threat -${-R.main.threat}. Side quest: +${R.side.xp} XP, +${R.side.scrip} scrip, +${R.side.happy}. Bonus quest: +${R.bonus.xp} XP, +${R.bonus.scrip} scrip. Events and reminders: +${R.event.xp} XP.<br><br>
  When the day ends, each unfinished main quest due that day costs happiness (${RULES.missBase} for the first, ${RULES.missStep} more for each day in a row with a miss, up to ${RULES.missMax}) and adds ${RULES.threatPerMiss} threat. Finishing it late pays half. A day with no misses and at least one main quest done gives +${RULES.goodDayBonus}.<br><br>
  At ${RULES.raidAt} threat a raid hits: -${RULES.raidHappiness} happiness, a quarter of your scrip, then threat resets. Fortify spends ${RULES.fortifyCost} scrip for -${RULES.fortifyAmount} threat.<br><br>
  Perks: tap a habit on each day you do it (+${R.habit.xp} XP). ${RULES.perkDays} days earns the perk. Levels need 100 XP × your current level.`;
}

// ---------- routing ----------
const TABS = ['stat', 'add', 'cal', 'data', 'setup'];
function route() {
  const h = location.hash.slice(1);
  ui.tab = TABS.includes(h) ? h : 'stat';
  if (ui.tab !== 'setup') ui.setupSec = null;
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('on', s.dataset.tab === ui.tab);
  for (const a of document.querySelectorAll('nav.tabs a')) {
    if (a.dataset.go === ui.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  render();
  window.scrollTo(0, 0);
  const sec = document.querySelector('.screen.on');
  enter(sec); glitch(sec.querySelector('h1')); sfx('tab');
}

function render() {
  applySettings();
  notify.schedule(state, itemsOn, fmtTime);
  setSound(state.settings.sound);
  renderChrome();
  bridge?.refresh();
  ({ stat: renderStat, add: renderAdd, cal: renderCal, data: renderData, setup: renderSetup })[ui.tab]();
}

// Radio ticker and radar, built from real data.
function renderChrome() {
  const day = tday(), s = state.stats;
  const open = state.items.filter(i => !i.done && (i.type === 'main' || i.type === 'side'));
  const next = state.items.filter(i => i.type === 'main' && !i.repeat && !i.done && i.date >= day).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
  const late = state.items.filter(i => isOverdue(i, day)).length;
  const facts = [
    next ? `Next main quest: ${next.title}, ${next.date === day ? 'today' : fmtDay(next.date).toLowerCase()} at ${fmtTime(next.time) || 'end of day'}.` : 'No main quests on the board. Quiet day at the outpost.',
    late ? `${late} overdue quest${late > 1 ? 's' : ''} out there. The settlers are muttering.` : 'No overdue quests. The settlers approve.',
    s.threat >= 60 ? `Threat level ${s.threat}. Raiders spotted on the ridge. Fortify or finish main quests.` : `Threat level ${s.threat}. Perimeter quiet.`,
    `Happiness at ${s.happiness}. ${s.happiness >= 75 ? 'Someone is playing the banjo again.' : s.happiness >= 45 ? 'Spirits holding.' : 'Morale is low. A win today would help.'}`,
  ];
  ticker($('ticker'), facts);
  radar($('radar'), open.map(i => ({ id: i.id, title: i.title, main: i.type === 'main' })));
}

// ---------- sheets (dialogs) ----------
const sheet = $('sheet'), form = $('sheet-form');
let sheetDone = null;
function openSheet(html, onSubmit) {
  form.innerHTML = html;
  sheetDone = onSubmit;
  sheet.showModal();
  form.querySelector('input,textarea')?.focus();
}
form.addEventListener('submit', e => {
  e.preventDefault();
  const v = e.submitter?.value;
  if (v === 'cancel') { sheet.close(); return; }
  const data = Object.fromEntries(new FormData(form));
  const keep = sheetDone?.(v, data);
  if (keep !== true) sheet.close();
});
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });

let sheetGeo = null, sheetFiles = [];
const fileUsed = id => state.items.some(i => i.files?.some(f => f.id === id)) || drafts.some(d => d.files?.some(f => f.id === id));
function fileChips(list, rmAct) {
  return list.map((f, i) => `<span class="fchip"><button type="button" data-fopen="${i}" title="Open ${esc(f.name)}">${esc(f.name)} <i>${sizeText(f.size)}</i></button><button type="button" data-frm="${i}" aria-label="Remove ${esc(f.name)}">×</button></span>`).join('');
}
async function addFiles(fileList, into) {
  for (const f of fileList) {
    try { into.push(await storeFile(f)); } catch (e) { toast(e.message || 'Couldn’t attach that file'); }
  }
}
function wireSheetExtras() {
  const list = $('e-files');
  sheetFiles = (form.dataset.files ? JSON.parse(form.dataset.files) : []).slice();
  const draw = () => { list.innerHTML = fileChips(sheetFiles) || '<span class="meta" style="margin:0">None</span>'; };
  draw();
  list.onclick = async e => {
    const o = e.target.closest('[data-fopen]'), r = e.target.closest('[data-frm]');
    if (o) { if (!(await openFile(sheetFiles[+o.dataset.fopen]))) toast('That file is on another device'); }
    if (r) { sheetFiles.splice(+r.dataset.frm, 1); draw(); }
  };
  $('e-file-in').onchange = async e => { await addFiles(e.target.files, sheetFiles); e.target.value = ''; draw(); };
  for (const b of form.querySelectorAll('[data-preset]')) b.onclick = () => addPreset($('e-links'), b.dataset.preset);
}
function addPreset(ta, name) {
  const url = LINK_PRESETS.find(p => p[0] === name)[1];
  ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + `${name} | ${url}`;
  ta.focus(); ta.dispatchEvent(new Event('input', { bubbles: true }));
}
function editSheet(it, { isNew = false, isDraft = false } = {}, onSave, onDelete) {
  form.dataset.files = JSON.stringify(it.files || []);
  const regs = state.settings.regions.map(r => `<option value="${esc(r.id)}" ${r.id === it.region ? 'selected' : ''}>${esc(r.name)}</option>`).join('');
  const types = Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${k === it.type ? 'selected' : ''}>${v}</option>`).join('');
  openSheet(`<h2>${isNew ? 'New item' : isDraft ? 'Edit before saving' : 'Edit'}</h2>
    <label class="f"><span class="lbl">Title</span><input type="text" name="title" id="e-title" required value="${esc(it.title)}"></label>
    <div class="grid2">
      <label class="f"><span class="lbl">Type</span><select name="type" id="e-type">${types}</select></label>
      <label class="f"><span class="lbl">Region</span><select name="region" id="e-region"><option value="">Unsorted</option>${regs}</select></label>
      <label class="f"><span class="lbl" id="e-date-l">${it.repeat ? 'Starts' : 'Date'}</span><input type="date" name="date" id="e-date" value="${esc(it.date || '')}"></label>
      <label class="f"><span class="lbl">Time</span><input type="time" name="time" id="e-time" value="${esc(it.time || '')}"></label>
    </div>
    ${repeatFields(it)}
    ${it.repeat && it.hits && !isDraft ? historyBlock(it) : ''}
    <div class="grid2">
      <label class="f"><span class="lbl">Place</span><input type="text" name="place" id="e-place" value="${esc(it.place || '')}" placeholder="Place name, or paste an Apple Maps link" autocomplete="off"></label>
      <label class="f"><span class="lbl">Icon</span><select name="icon" id="e-icon"><option value="">Auto (${esc(ICONS[iconFor({ ...it, icon: null })][0])})</option>${Object.entries(ICONS).map(([k, [t]]) => `<option value="${k}" ${it.icon === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
    </div>
    <div id="e-maps">${placeLink(it.place, it.geo)}</div>
    <label class="f"><span class="lbl">Alert</span><select name="alert" id="e-alert">
      <option value="">Default (${esc(notify.LEADS.find(l => l[0] === +(state.settings.notify?.lead ?? 10))?.[1].toLowerCase() || '10 min before')})</option>
      <option value="none" ${it.alert === 'none' ? 'selected' : ''}>No alert</option>
      ${notify.LEADS.map(([m, t]) => `<option value="${m}" ${it.alert !== undefined && it.alert !== null && it.alert !== 'none' && +it.alert === m ? 'selected' : ''}>${t}</option>`).join('')}
    </select></label>
    <label class="f"><span class="lbl">Link buttons</span><textarea name="links" id="e-links" rows="2" placeholder="One per line: a URL, or Label | URL">${esc(linksText(it.links))}</textarea></label>
    <div class="chips-row" style="margin:-4px 0 12px">${LINK_PRESETS.map(([n]) => `<button type="button" class="btn out sm" data-preset="${n}">+ ${n}</button>`).join('')}</div>
    <div class="f"><span class="lbl">Files <span class="meta" style="margin:0">(kept on this device)</span></span><div id="e-files" class="filelist"></div><label class="btn out sm attach" style="align-self:flex-start">Add file<input type="file" id="e-file-in" multiple class="hide"></label></div>
    <label class="f"><span class="lbl">Notes</span><textarea name="notes" id="e-notes" style="min-height:70px;border-color:var(--c3)">${esc(it.notes || '')}</textarea></label>
    <div class="btns"><button class="btn pri wide" value="save">Save</button>${onDelete ? '<button class="btn" value="delete" formnovalidate>Delete</button>' : ''}<button class="btn" value="cancel" formnovalidate>Cancel</button></div>`,
  (v, d) => {
    if (v === 'delete') { onDelete(); return; }
    // If the title still holds the date/time words we filled in, drop them from it.
    let title = d.title.trim() || it.title;
    const p = parseChunk(title, now());
    if ((p.date || p.time) && (p.date || null) === (d.date || null) && (!p.time || p.time === d.time)) title = p.title;
    const repeat = readRepeat(d.date || tday());
    const links = parseLinks(d.links);
    onSave({ links: links.length ? links : null, files: sheetFiles.length ? sheetFiles : null, title, type: d.type, region: d.region || null, date: (repeat && !d.date) ? tday() : d.date || null, time: d.time || null, notes: d.notes.trim(), repeat, place: d.place.trim() || null, geo: d.place.trim() ? sheetGeo : null, icon: d.icon || null, alert: d.alert === '' ? null : d.alert === 'none' ? 'none' : +d.alert });
  });
  wireRepeat();
  wireSheetExtras();
  sheetGeo = it.geo || null;
  attachPlaceBox($('e-place'), ({ name, geo }) => { if (geo === undefined) geo = name ? sheetGeo : null; sheetGeo = geo; $('e-maps').innerHTML = placeLink(name, geo); });
  liveFill(isNew);
}

// ---------- repeat picker ----------
const PRESETS = {
  none: null,
  day: { freq: 'day', every: 1 },
  weekdays: { freq: 'week', every: 1, days: [1, 2, 3, 4, 5] },
  week: { freq: 'week', every: 1 },
  week2: { freq: 'week', every: 2 },
  month: { freq: 'month', every: 1 },
  year: { freq: 'year', every: 1 },
};
function presetOf(r) {
  if (!r) return 'none';
  const k = Object.keys(PRESETS).find(k => {
    const p = PRESETS[k];
    return p && p.freq === r.freq && p.every === r.every && (!p.days || (r.days || []).join() === p.days.join()) && (p.days || r.freq !== 'week' || (r.days || []).length === 1);
  });
  return k || 'custom';
}
function repeatFields(it) {
  const r = it.repeat, start = it.date ? fromKey(it.date) : new Date();
  const days = r?.days?.length ? r.days : [start.getDay()];
  const opt = (v, t) => `<option value="${v}" ${presetOf(r) === v ? 'selected' : ''}>${t}</option>`;
  return `<div class="rep">
    <label class="f"><span class="lbl">Repeat</span><select id="e-rep" aria-label="Repeat">
      ${opt('none', 'Does not repeat')}${opt('day', 'Every day')}${opt('weekdays', 'Weekdays (Mon–Fri)')}${opt('week', 'Every week')}${opt('week2', 'Every other week')}${opt('month', 'Every month')}${opt('year', 'Every year')}${opt('custom', 'Custom…')}
    </select></label>
    <div id="rep-box" class="${r ? '' : 'hide'}">
      <div class="rep-row"><span>Every</span><input type="number" id="e-every" min="1" max="99" value="${r?.every || 1}" aria-label="Repeat every"><select id="e-freq" aria-label="Repeat unit">${['day', 'week', 'month', 'year'].map(f => `<option value="${f}" ${(r?.freq || 'week') === f ? 'selected' : ''}>${f}s</option>`).join('')}</select></div>
      <div class="rep-days ${(r?.freq || 'week') === 'week' ? '' : 'hide'}" id="rep-days" role="group" aria-label="On these days">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label class="rd"><input type="checkbox" name="rd" value="${d}" ${days.includes(d) ? 'checked' : ''}><span>${'SMTWTFS'[d]}</span></label>`).join('')}</div>
      <label class="f rep-end"><span class="lbl">Ends (optional)</span><input type="date" id="e-end" value="${esc(r?.end || '')}"></label>
      <div class="meta" id="rep-say"></div>
    </div>
  </div>`;
}
function readRepeat(startDay) {
  if (!$('e-rep') || $('e-rep').value === 'none') return null;
  const days = [...form.querySelectorAll('[name=rd]:checked')].map(x => +x.value);
  return cleanRule({ freq: $('e-freq').value, every: $('e-every').value, days, end: $('e-end').value || null }, startDay);
}
function setRepeatFields(rule, startDay) {
  $('e-rep').value = presetOf(rule);
  $('rep-box').classList.toggle('hide', !rule);
  if (!rule) return;
  $('e-every').value = rule.every; $('e-freq').value = rule.freq;
  const days = rule.days?.length ? rule.days : [fromKey(startDay || tday()).getDay()];
  form.querySelectorAll('[name=rd]').forEach(x => { x.checked = days.includes(+x.value); });
  $('rep-days').classList.toggle('hide', rule.freq !== 'week');
}
function wireRepeat() {
  const say = () => {
    const r = readRepeat($('e-date').value || tday());
    $('e-date-l').textContent = r ? 'Starts' : 'Date';
    $('rep-say').textContent = r ? `${repeatText(r, $('e-date').value || tday())}.` + (r && $('e-date').value && !occursOn(r, $('e-date').value, $('e-date').value) ? ' Starts on the first matching day.' : '') : '';
  };
  $('e-rep').addEventListener('change', () => {
    const v = $('e-rep').value;
    if (v === 'custom') { $('rep-box').classList.remove('hide'); }
    else setRepeatFields(PRESETS[v] && cleanRule(PRESETS[v], $('e-date').value || tday()), $('e-date').value);
    say();
  });
  for (const id of ['e-every', 'e-freq', 'e-end', 'e-date']) $(id).addEventListener('input', () => {
    if (id === 'e-freq') $('rep-days').classList.toggle('hide', $('e-freq').value !== 'week');
    if (id !== 'e-date' && id !== 'e-end') $('e-rep').value = presetOf(readRepeat($('e-date').value || tday()));
    say();
  });
  $('rep-days').addEventListener('change', () => { $('e-rep').value = presetOf(readRepeat($('e-date').value || tday())); say(); });
  say();
}

// ---------- long-term record ----------
function gridHtml(cells, label) {
  const tip = { done: 'done', miss: 'missed', off: 'not scheduled', today: 'due today', future: '' };
  return `<div class="hgrid" role="img" aria-label="${esc(label)}">${cells.map(c => `<i class="${c.s}" title="${esc(fmtDay(c.d))}${tip[c.s] ? ': ' + tip[c.s] : ''}"></i>`).join('')}</div>`;
}
function historyBlock(it) {
  const day = tday(), t = track(it, day);
  const cells = grid(d => occursOn(it.repeat, it.date, d), d => !!it.hits?.[d], day, 16);
  return `<div class="hist"><div class="row"><span class="lbl">Last 16 weeks</span><span class="meta">${t.total} done in all</span></div>
    ${gridHtml(cells, `${it.title}: last 16 weeks`)}
    <div class="hstats"><div><b>${t.streak}</b><span>in a row</span></div><div><b>${t.best}</b><span>best run</span></div><div><b>${t.pct ?? '—'}${t.pct != null ? '%' : ''}</b><span>last 30 days</span></div></div></div>`;
}

// Fill date, time (and for new items type and region) as you type the title.
function liveFill(isNew) {
  const title = $('e-title'), touched = new Set();
  for (const id of ['e-type', 'e-region', 'e-date', 'e-time', 'e-rep']) $(id).addEventListener('input', () => touched.add(id));
  const hint = document.createElement('div');
  hint.className = 'meta detect';
  title.closest('label').after(hint);
  const run = () => {
    const p = parseChunk(title.value || '', now());
    const set = (id, v) => { if (!touched.has(id) && v != null && $(id).value !== v) { $(id).value = v; $(id).classList.add('flash'); setTimeout(() => $(id).classList.remove('flash'), 500); } };
    if (p.date) set('e-date', p.date);
    if (p.time) set('e-time', p.time);
    if (isNew && p.type !== 'review') { set('e-type', p.type); if (p.region) set('e-region', p.region); }
    if (p.place && !$('e-place').value) { $('e-place').value = p.place; $('e-maps').innerHTML = placeLink(p.place, null); }
    if (p.repeat && !touched.has('e-rep')) { setRepeatFields(p.repeat, p.date); $('e-rep').dispatchEvent(new Event('change')); setRepeatFields(p.repeat, p.date); }
    hint.textContent = p.date || p.time ? `Detected: ${[p.repeat && repeatText(p.repeat, p.date), p.date && fmtDay(p.date), p.time && fmtTime(p.time), isNew && p.type !== 'review' && TYPES[p.type]].filter(Boolean).join(' · ')}` : '';
  };
  title.addEventListener('input', run);
  if (isNew) run();
}

function habitSheet(h) {
  const id = h?.id;
  openSheet(`<h2>${h ? 'Edit perk' : 'New perk'}</h2>
    <label class="f"><span class="lbl">Habit</span><input type="text" name="name" id="h-name" required placeholder="Morning run" value="${esc(h?.name || '')}"></label>
    <label class="f"><span class="lbl">Perk name</span><input type="text" name="perk" id="h-perk" required placeholder="Iron Will" value="${esc(h?.perk || '')}"></label>
    <div class="meta">Do it on ${RULES.perkDays} days to earn the perk. Days don’t have to be in a row.</div>
    <div class="btns"><button class="btn pri wide" value="save">Save</button>${h ? '<button class="btn" value="delete" formnovalidate>Delete</button>' : ''}<button class="btn" value="cancel" formnovalidate>Cancel</button></div>`,
  (v, d) => {
    h = id && state.habits.find(x => x.id === id);   // a sync may have replaced it while the sheet was open
    if (v === 'delete') { state.habits = state.habits.filter(x => x.id !== id); commit('Perk removed'); return; }
    if (h) Object.assign(h, { name: d.name.trim(), perk: d.perk.trim() });
    else state.habits.push({ id: uid(), name: d.name.trim(), perk: d.perk.trim(), days: [], earned: null });
    commit(h ? 'Saved' : 'Perk added');
  });
}

function confirmSheet(title, text, okLabel, onOk) {
  openSheet(`<h2>${esc(title)}</h2><div class="note">${esc(text)}</div>
    <div class="btns"><button class="btn pri wide" value="ok">${esc(okLabel)}</button><button class="btn" value="cancel">Cancel</button></div>`, v => { if (v === 'ok') onOk(); });
}

// Copy text; if the clipboard is refused, show it to copy by hand.
async function copyText(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg || 'Copied'); return; } catch {}
  openSheet(`<h2>Copy this</h2><textarea id="copy-box" readonly style="min-height:220px;font-size:14px">${esc(text)}</textarea>
    <div class="btns"><button class="btn pri wide" value="cancel">Done</button></div>`);
  const b = $('copy-box'); b.focus(); b.select();
}

async function saveFile(filename, data, mime) {
  if (window.claude?.use) {
    try {
      const dl = await window.claude.use('downloads');
      if (dl) { await dl.save({ filename, data }); return; }
    } catch (e) { if (e?.code === 'declined' || /declin|cancel/i.test(e?.message || '')) return; }
    return copyText(data, 'Copied. Paste it into a file named ' + filename);
  }
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function openEdit(shown) {
  editSheet(shown, {}, patch => {
    // A sync may have replaced the item while the sheet was open: change the current one.
    let it = state.items.find(i => i.id === shown.id);
    if (!it) { it = { ...shown }; state.items.push(it); }
    // moving a missed quest to a new date gives it a fresh deadline
    if (patch.date !== it.date && (!patch.date || patch.date >= tday())) it.penalized = null;
    if (patch.repeat) { it.hits ||= {}; it.done = false; it.doneDay = null; } else delete it.repeat;
    Object.assign(it, patch); if (!patch.repeat) delete it.repeat; for (const k of ['geo', 'alert', 'icon', 'links', 'files']) if (it[k] == null) delete it[k]; pickBonus(state, tday()); commit('Saved');
  },
    () => { state.items = state.items.filter(i => i.id !== shown.id); commit('Deleted'); });
}

// ---------- actions ----------
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  const row = btn.closest('[data-id]');
  const it = row && state.items.find(i => i.id === row.dataset.id);
  switch (act) {
    case 'done': {
      if (!it) return;
      if (it.type === 'review') { toast('Sort it first: tap the title'); return; }
      const occ = row.dataset.occ || null;
      if (occ && occ > tday()) { toast('That day hasn’t come yet'); return; }
      const box = btn.getBoundingClientRect();
      const r = complete(state, it.id, now(), occ);
      blip(!!r);
      commit(r ? rewardText(r) : 'Marked not done');
      if (r) {
        burst(box.left + box.width / 2, box.top, `+${r.xp} XP`);
        document.querySelector(`.screen.on [data-id="${CSS.escape(it.id)}"]${occ ? `[data-occ="${occ}"]` : ''}`)?.classList.add('pop');
      }
      break;
    }
    case 'edit':
      if (it) openEdit(it);
      break;
    case 'qmenu': {
      if (!it) return;
      const r = btn.getBoundingClientRect();
      openQuick(it, r.left, r.bottom + 6, { focusMove: true });
      break;
    }
    case 'all-sides': ui.allSides = !ui.allSides; renderStat(); break;
    case 'fortify':
      if (fortify(state, now())) { blip(); commit(`Threat -${RULES.fortifyAmount}`); }
      break;
    case 'new-perk':
      habitSheet(null);
      break;
    case 'reg-color': {
      const r = state.settings.regions.find(x => x.id === btn.dataset.reg);
      if (r) { r.color = btn.dataset.color; commit(); }
      break;
    }
    case 'accept':
      state.bonus.accepted = true; blip(); commit('Bonus quest accepted');
      break;
    case 'habit': {
      const h = state.habits.find(x => x.id === btn.closest('[data-hid]').dataset.hid);
      const had = h.days.includes(tday());
      const box = btn.getBoundingClientRect();
      habitCheck(state, h.id, now()); blip(!had);
      if (!had) burst(box.left + box.width / 2, box.top + 10, `+${RULES.reward.habit.xp} XP`);
      commit(had ? 'Unchecked' : h.earned === tday() ? `PERK EARNED: ${h.perk.toUpperCase()}` : `+${RULES.reward.habit.xp} XP · ${h.name}`);
      break;
    }
    case 'habit-edit':
      habitSheet(state.habits.find(x => x.id === btn.closest('[data-hid]').dataset.hid));
      break;
    case 'draft-edit': {
      const i = +btn.closest('[data-draft]').dataset.draft, d = drafts[i];
      editSheet(d, { isDraft: true }, patch => { Object.assign(d, patch, { flags: [], touched: true }); renderAdd(); });
      break;
    }
    case 'draft-drop':
      dropped.push(...drafts.splice(+btn.closest('[data-draft]').dataset.draft, 1).map(d => d.raw)); renderAdd();
      break;
    case 'pick':
      ui.calSel = btn.dataset.day; renderCal();
      break;
    case 'glance': {
      const go = btn.dataset.go;
      if (go === 'cal') { location.hash = '#cal'; break; }
      const target = go.startsWith('item:') ? document.querySelector(`#s-stat .item[data-id="${CSS.escape(go.slice(5))}"]`) : $(go);
      if (!target) break;
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (target.classList.contains('item')) { target.classList.add('flash'); setTimeout(() => target.classList.remove('flash'), 1400); }
      break;
    }
    case 'setup-sec': ui.setupSec = btn.dataset.sec; renderSetup(); window.scrollTo(0, 0); break;
    case 'setup-back': ui.setupSec = null; renderSetup(); window.scrollTo(0, 0); break;
    case 'theme':
      state.settings.theme = btn.dataset.themeId; commit();
      break;
  }
});

$('qa').addEventListener('input', quickPreview);
$('qa').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); quickAdd(); } });
$('qa-go').onclick = quickAdd;

// Swipe a row right to complete it (phones and trackpads).
{
  let row = null, x0 = 0, y0 = 0, dx = 0, swiping = false;
  document.addEventListener('pointerdown', e => {
    const r = e.target.closest('.list .item[data-id]');
    if (!r || e.button !== 0 || e.pointerType === 'mouse') return;
    row = r; x0 = e.clientX; y0 = e.clientY; dx = 0; swiping = false;
  });
  document.addEventListener('pointermove', e => {
    if (!row) return;
    dx = e.clientX - x0;
    if (!swiping && Math.abs(e.clientY - y0) > 12) { row = null; return; }
    if (!swiping && dx > 14) swiping = true;
    if (swiping) { row.style.transform = `translateX(${Math.max(0, Math.min(dx, 140))}px)`; row.classList.toggle('arm', dx > 90); }
  });
  const end = () => {
    if (!row) return;
    const r = row; row = null;
    r.style.transform = ''; r.classList.remove('arm');
    if (swiping && dx > 90) { r.querySelector('[data-act=done]')?.click(); }
    if (swiping) { const block = ev => { ev.stopPropagation(); ev.preventDefault(); }; document.addEventListener('click', block, { capture: true, once: true }); setTimeout(() => document.removeEventListener('click', block, { capture: true }), 300); }
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', () => { if (row) { row.style.transform = ''; row.classList.remove('arm'); row = null; } });
}


// Sort what's in the box. Items you already edited or removed below stay that
// way (matched by the words they came from) while the rest is sorted afresh.
let liveTimer, dropped = [];
function resort() {
  clearTimeout(liveTimer);
  const text = $('cap-text').value.trim(), edited = drafts.filter(d => d.touched), out = [];
  const gone = dropped.slice();
  for (const d of applyCap(text ? sortInput(text, now()) : [])) {
    const g = gone.indexOf(d.raw), k = edited.findIndex(x => x.raw === d.raw);
    if (g >= 0) gone.splice(g, 1);
    else if (k >= 0) out.push(...edited.splice(k, 1));
    else out.push(d);
  }
  if (!text) dropped = [];
  drafts = out;
  renderAdd();
}
const resortLive = () => { clearTimeout(liveTimer); liveTimer = setTimeout(resort, 280); };
$('sort').onclick = () => { if ($('cap-text').value.trim()) resort(); else toast('Type something first'); };
$('cap-text').addEventListener('input', resortLive);
$('cap-opts').addEventListener('input', () => { renderCapSummary(); resortLive(); });
$('co-clear').onclick = () => { resetCapOpts(); renderCapSummary(); resortLive(); };
for (const b of $('cap-opts').querySelectorAll('[data-preset]')) b.onclick = () => addPreset($('co-links'), b.dataset.preset);
$('cap-attach').onchange = async e => { await addFiles(e.target.files, capFiles); e.target.value = ''; renderCapFiles(); };
$('cap-files').onclick = async e => {
  const o = e.target.closest('[data-fopen]'), r = e.target.closest('[data-frm]');
  if (o) { if (!(await openFile(capFiles[+o.dataset.fopen]))) toast('Couldn’t open that file'); }
  if (r) { const [f] = capFiles.splice(+r.dataset.frm, 1); if (!fileUsed(f.id)) dropFile(f.id); renderCapFiles(); }
};
$('cap-text').addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('sort').click(); } });
// Desktop keyboard: 1–5 switch screens, N jumps to quick capture.
document.addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !typing && !sheet.open) { e.preventDefault(); undo(); return; }
  if (e.key === '/' && !typing && !sheet.open) { e.preventDefault(); location.hash = 'stat'; setTimeout(() => $('qa').focus(), 50); return; }
  // Option+Command (or Ctrl+Alt) with the arrow keys steps through the screens.
  if ((e.metaKey || e.ctrlKey) && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !sheet.open) {
    e.preventDefault(); closeQuick();
    const k = TABS.indexOf(ui.tab), n = TABS.length;
    location.hash = TABS[(k + (e.key === 'ArrowRight' ? 1 : n - 1)) % n];
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || sheet.open || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
  const i = '12345'.indexOf(e.key);
  if (i >= 0) location.hash = TABS[i];
  if (e.key === 'n' || e.key === 'N') { e.preventDefault(); location.hash = 'add'; setTimeout(() => $('cap-text').focus(), 50); }
});
$('confirm-all').onclick = () => {
  resort();   // take in anything typed since the last sort
  if (!drafts.length) return;
  const added = [];
  for (const d of drafts) added.push({ id: uid(), title: d.title, type: d.type, region: d.region, date: d.date, time: d.time, notes: d.notes || '', done: false, created: Date.now(), ...(d.place ? { place: d.place, ...(d.geo ? { geo: d.geo } : {}) } : {}), ...(d.icon ? { icon: d.icon } : {}), ...(d.alert != null ? { alert: d.alert } : {}), ...(d.links?.length ? { links: d.links } : {}), ...(d.files?.length ? { files: d.files } : capFiles.length ? { files: capFiles.slice() } : {}), ...(d.repeat ? { repeat: d.repeat, hits: {} } : {}) });
  state.items.push(...added);
  drafts = []; dropped = []; $('cap-text').value = ''; capFiles = []; resetCapOpts(); renderCapFiles(); renderCapSummary();
  pickBonus(state, tday());
  const f = filedMsg(added);
  blip(); commit(f.msg, { go: f.go });
};
$('discard').onclick = () => { drafts = []; dropped = []; for (const f of capFiles) if (!fileUsed(f.id)) dropFile(f.id); capFiles = []; renderCapFiles(); renderAdd(); };
$('cap-manual').onclick = () => editSheet({ title: '', type: 'main', region: 'work', date: tday(), time: '17:00' }, { isNew: true }, patch => {
  if (!patch.repeat) delete patch.repeat;
  const it = { id: uid(), ...patch, done: false, created: Date.now(), ...(patch.repeat ? { hits: {} } : {}) };
  for (const k of ['geo', 'alert', 'icon', 'place', 'links', 'files']) if (it[k] == null) delete it[k];
  state.items.push(it);
  
  if (patch.type === 'side') pickBonus(state, tday());
  const f = filedMsg([it]); commit(f.msg, { go: f.go });
});

$('v-week').onclick = () => { ui.calView = 'week'; renderCal(); };
$('v-month').onclick = () => { ui.calView = 'month'; renderCal(); };
$('cal-today').onclick = () => { ui.calSel = tday(); renderCal(); };
const calStep = dir => {
  if (ui.calView === 'week') ui.calSel = addDays(ui.calSel, 7 * dir);
  else { const d = fromKey(ui.calSel); ui.calSel = dayKey(new Date(d.getFullYear(), d.getMonth() + dir, 1)); }
  renderCal();
};
$('cal-prev').onclick = () => calStep(-1);
$('cal-next').onclick = () => calStep(1);
$('ics-out').onclick = () => saveFile('outpost-quests.ics', toICS(state.items, state.settings.regions), 'text/calendar');
$('ics-in').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const evs = fromICS(await f.text());
  let added = 0;
  for (const ev of evs) {
    if (ev.uid && state.items.some(i => i.uid === ev.uid)) continue;
    const guess = sortInput(ev.title, now())[0];
    state.items.push({ id: uid(), uid: ev.uid, title: ev.title, type: 'event', region: guess?.region || 'self', date: ev.date, time: ev.time, notes: ev.notes || '', done: false, created: Date.now() });
    added++;
  }
  commit(`Imported ${added} event${added === 1 ? '' : 's'}`);
};

const planPrompt = () => weekSummaryText(state, now()) + '\n\nPlease help me plan next week: which main quests to put on which days, what to move or drop, and one or two habits to focus on. Keep it short and give me lines I can paste back into quick capture, like "send report by fri 5".';
$('plan').onclick = () => copyText(planPrompt(), 'Copied. Paste it into a Claude chat');
$('copy-sum').onclick = () => copyText(weekSummaryText(state, now()), 'Week summary copied');

// settings
$('t-scan').onclick = () => { state.settings.scanlines = !state.settings.scanlines; commit(); };
$('t-glow').onclick = () => { const g = ['off', 'low', 'high']; state.settings.glow = g[(g.indexOf(state.settings.glow) + 1) % 3]; commit(); };
$('t-hap').onclick = () => { state.settings.haptics = !state.settings.haptics; commit(); blip(); };
function renderNotify() {
  const n = state.settings.notify || {}, perm = notify.permission();
  const on = n.on && perm === 'granted';
  const b = $('t-notify'); b.textContent = on ? 'On' : 'Off'; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
  const lead = $('t-lead');
  if (!lead.options.length) lead.innerHTML = notify.LEADS.map(([m, l]) => `<option value="${m}">${l}</option>`).join('');
  lead.value = String(n.lead ?? 10); lead.disabled = !on;
  const hint = $('notify-hint');
  hint.textContent = perm === 'unsupported' ? (notify.isiPhone() && !notify.standalone() ? 'On iPhone, add this site to your Home Screen first (Share, then Add to Home Screen), then open it from there.' : 'This browser can\'t show notifications.')
    : perm === 'denied' ? 'Notifications are blocked for this site. Turn them on in your browser or phone settings.'
    : on ? 'Alerts arrive while the app is open or in the background. If it was closed, you get a recap when you open it.'
    : notify.isiPhone() && !notify.standalone() ? 'On iPhone, alerts need the Home Screen version (Share, then Add to Home Screen).' : 'Get an alert before anything with a time.';
}
$('t-notify').onclick = async () => {
  const n = state.settings.notify ||= { on: false, lead: 10 };
  if (n.on && notify.permission() === 'granted') { n.on = false; commit('Alerts off'); return; }
  const p = await notify.ask();
  if (p === 'granted') { n.on = true; commit('Alerts on'); }
  else renderNotify();
};
$('t-lead').onchange = e => { state.settings.notify.lead = +e.target.value; commit(); };
$('t-snd').onclick = () => { state.settings.sound = !state.settings.sound; commit(); blip(); };
$('t-end').onchange = e => {
  // keep the current game day stable when the rule changes
  state.settings.dayEnd = +e.target.value;
  state.lastDay = state.lastDay > tday() ? tday() : state.lastDay;
  commit('Day end changed');
};
let regTimer;
const renameRegion = (e, msg) => {
  const r = state.settings.regions.find(x => x.id === e.target.dataset.reg);
  const v = e.target.value.trim() || r?.label;
  if (r && v !== r.name) { r.name = v; commit(msg); }
};
$('regions').addEventListener('input', e => { clearTimeout(regTimer); regTimer = setTimeout(() => renameRegion(e), 600); });
$('regions').addEventListener('change', e => { clearTimeout(regTimer); renameRegion(e, 'Region renamed'); });
$('exp').onclick = () => saveFile(`outpost-backup-${dayKey(now())}.json`, JSON.stringify(state, null, 1), 'application/json');
$('imp').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const s = migrate(JSON.parse(await f.text()));
    if (!s) throw 0;
    confirmSheet('Restore backup?', `This replaces everything here with the backup (${s.items.length} items).`, 'Restore', () => {
      // The backup replaces everything, on every synced device.
      const t = Date.now();
      s.resetAt = t; s.deleted = { ...state.deleted };
      for (const r of [...s.items, ...s.habits]) { r.updated = t; delete s.deleted[r.id]; }
      // Calendar links only for what's in the backup: nothing gets deleted in Google.
      const ids = new Set(s.items.map(i => i.id));
      s.gcal = { ...state.gcal, map: Object.fromEntries(Object.entries(state.gcal?.map || {}).filter(([id]) => ids.has(id))) };
      state = s; rollover(state, now()); commit('Restored');
    });
  } catch { toast('That file isn’t an Outpost backup'); }
};
$('reset').onclick = () => confirmSheet('Reset everything?', 'This deletes all items, perks and history here. Back up first if you might want them.', 'Reset', () => {
  const { settings, deleted } = state; state = Object.assign(newState(), { settings, gcal: { map: {} }, deleted, resetAt: Date.now() }); commit('Reset');
});
$('demo').onclick = () => confirmSheet('Load sample week?', 'Adds sample quests, events, perks and a week of happiness history so you can see every screen working. You can reset afterwards.', 'Load', () => { loadDemo(); commit('Sample week loaded'); });

function loadDemo() {
  const d = tday(), ws = weekStart(d);
  const add = (title, type, region, date, time, done) => {
    const it = { id: uid(), title, type, region, date, time, notes: '', done: false, created: Date.now() };
    state.items.push(it);
    if (done) { it.done = true; it.doneDay = date || d; it.reward = RULES.reward[type]; }
    return it;
  };
  add('Send Q4 report to Dana', 'main', 'work', d, '17:00');
  add('Dentist booking call', 'main', 'health', d, '12:00');
  add('Pay electric bill', 'main', 'home', d, '09:00', true);
  add('Team standup', 'event', 'work', d, '09:00');
  add('Review budget with Dana', 'event', 'work', d, '14:30');
  add('Call Mom', 'reminder', 'people', addDays(d, 3), '09:00');
  add('Dentist', 'event', 'health', addDays(d, 7), '15:00');
  add('Grade unit essays', 'main', 'work', addDays(d, 1), '17:00');
  add('Look at a new standing desk', 'side', 'home', null, null);
  add('Return the library book', 'side', 'self', null, null);
  add('Clean out the garage', 'side', 'home', null, null);
  add('Gift for Sam’s birthday', 'review', null, null, null);
  // repeating tasks with ~10 weeks of history
  const rep = (title, type, region, time, rule, skip) => {
    const start = addDays(d, -70), it = add(title, type, region, start, time);
    it.repeat = cleanRule(rule, start); it.hits = {};
    for (let k = start, n = 0; k < d; k = addDays(k, 1)) if (occursOn(it.repeat, start, k) && !skip(n++)) it.hits[k] = { at: Date.now(), r: RULES.reward[type] };
  };
  rep('Gym', 'main', 'health', '06:30', { freq: 'week', every: 1, days: [1, 3, 5] }, n => n % 7 === 3 || n === 28);
  rep('Take out the trash', 'reminder', 'home', '20:00', { freq: 'week', every: 2, days: [0] }, () => false);
  rep('Read 20 minutes', 'side', 'self', null, { freq: 'day', every: 1 }, n => n % 5 === 2 || (n > 40 && n < 44));
  for (let i = 0; i < 7; i++) {
    const k = addDays(ws, i);
    if (k < d) {
      const m = add(['Lesson plans', 'Gym session', 'Groceries', 'Expense report', 'Fix the bike', 'Email parents', 'Laundry'][i], 'main', ['work', 'health', 'home', 'work', 'home', 'work', 'home'][i], k, '17:00', i !== 1);
      if (i === 1) { m.penalized = k; state.log.push({ day: k, kind: 'miss', xp: 0, scrip: 0, happy: -5, threat: 20, text: 'Missed: Gym session' }); }
      state.history[k] = [71, 68, 66, 70, 73, 76, 78][i];
      state.log.push({ day: k, kind: 'main', xp: 40, scrip: 25, happy: 2, threat: -5, text: 'sample' });
    }
  }
  state.history[addDays(ws, -1)] = 71;
  const mk = (name, perk, n) => ({ id: uid(), name, perk, days: Array.from({ length: n }, (_, i) => addDays(d, -i - 1)), earned: null });
  state.habits.push(mk('Morning run', 'Iron Will', 14), mk('Inbox zero', 'Scrapper', 6));
  Object.assign(state.stats, { happiness: 78, threat: 20, scrip: 140, xp: 2350 });
  state.bonus = null; pickBonus(state, d);
}

// ---------- voice capture ----------
(async () => {
  const mic = $('mic'), box = $('cap-text');
  let dict = null, rec = null, live = false;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const append = t => { box.value = (box.value.trim() ? box.value.trim() + ', ' : '') + t.trim(); };
  const setLive = on => { live = on; mic.classList.toggle('live', on); mic.textContent = on ? 'Stop' : 'Voice'; };
  if (window.claude?.use) {
    try { dict = await window.claude.use('dictation'); } catch {}
    if (dict) {
      dict.onFinal(({ text }) => append(text));
      dict.onState(({ state: st }) => setLive(st === 'listening'));
    }
  }
  if (!dict && SR && !window.claude?.use) {
    rec = new SR(); rec.continuous = true; rec.interimResults = false; rec.lang = navigator.language || 'en-US';
    rec.onresult = ev => { for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) append(ev.results[i][0].transcript); };
    rec.onend = () => setLive(false);
  }
  if (!dict && !rec) return;
  mic.classList.remove('hide');
  mic.onclick = () => {
    if (dict) { (live ? dict.stop() : dict.start()).catch(() => toast('Voice is not available here')); return; }
    if (live) rec.stop(); else { try { rec.start(); setLive(true); } catch { toast('Voice is not available here'); } }
  };
})();

// ---------- boot ----------
addEventListener('hashchange', route);
applySettings();
ripples();
smoothTyping(() => { if (state.settings.sound) sfx('type'); });
seen = marks();
{
  const lv = levelInfo(state.stats.xp), d = tday();
  const due = state.items.filter(i => i.type === 'main' && !i.done && i.date && i.date <= d).length;
  boot([
    'OUTPOST OS v0.16  ·  PERSONAL TERMINAL',
    '(C) 2026 OUTPOST COUNCIL. NO WARRANTY. MAYBE SOME.',
    '',
    `> MEMORY CHECK ............ OK`,
    `> SYNCING QUEST LOG ....... ${state.items.length} RECORDS`,
    `> WANDERER ................ LVL ${lv.level} ${rankFor(lv.level).toUpperCase()}`,
    `> SETTLEMENT HAPPINESS .... ${state.stats.happiness}%`,
    `> MAIN QUESTS DUE ......... ${due}`,
    `> PERIMETER ............... ${state.stats.threat >= 60 ? 'HOSTILES NEAR' : 'SECURE'}`,
    '',
    'WELCOME BACK.',
  ], () => {
    const missed = notify.missedSinceLastOpen(state, itemsOn);
    if (missed.length) toast(missed.length === 1 ? `Missed alert: ${missed[0].it.title} at ${fmtTime(missed[0].it.time)}` : `Missed ${missed.length} alerts: ${missed.slice(0, 3).map(a => a.it.title).join(', ')}${missed.length > 3 ? '…' : ''}`);
  });
}
// Email summary card (js/inbox.js). Its key arrives once through an #inbox=KEY link.
const inbox = mountInbox($('inbox-card'), { getKey: () => state.settings.inboxKey, getFirebase: firebaseHandle, toast });
function takeInboxKey() {
  const k = inboxKeyFromHash();
  if (!k) return;
  state.settings.inboxKey = k; keep(); inbox.refresh();
  toast('Email summary connected');
}
takeInboxKey();
addEventListener('hashchange', takeInboxKey);

// Claude access (js/claude.js): a private copy Claude can read, and requests
// from Claude to add, change or finish quests, applied here with undo.
let syncReady;
const firstSync = new Promise(r => { syncReady = r; });
var bridge = mountClaude({
  ready: firstSync,
  getKey: () => state.settings.claudeKey, getState: () => state, getFirebase: firebaseHandle, complete,
  dayOf: s => today(s, now()),
  onChanges: done => { blip(); commit(done.length === 1 ? `Claude ${done[0]}` : `Claude made ${done.length} changes: ${done.join(', ')}`); },
});
bridge.refresh();
const claudeLine = k => `Outpost key for Claude: ${k}`;
function renderClaude() {
  const box = $('claude-box');
  if (!box) return;
  if (window.claude?.use) { box.innerHTML = `<div class="meta" style="margin:0">Claude access runs in the web app at its own address.</div>`; return; }
  const k = state.settings.claudeKey;
  box.innerHTML = k
    ? `<div class="meta" style="margin:0 0 8px">On. Claude can read your open quests, the last 30 days of finished ones, habits and stats, and can add, change or finish quests. It can’t delete anything, and every change it makes shows here with Undo. Your email summary, alert settings and exact map pins stay out.</div>
       <div class="btns"><button class="btn pri" type="button" id="cl-copy">Copy key for Claude</button><button class="btn out" type="button" id="cl-new">New key</button><button class="btn" type="button" id="cl-off">Turn off</button></div>`
    : `<div class="meta" style="margin:0 0 8px">Let Claude read your quest log and add or update quests for you. It gets a private copy behind a long random key; your account data stays locked to your sign-in.</div>
       <div class="btns"><button class="btn pri" type="button" id="cl-on">Turn on</button></div>`;
  if ($('cl-on')) $('cl-on').onclick = () => { state.settings.claudeKey = newKey(); commit('Claude access on. Copy the key and paste it to Claude', { undoable: false }); bridge.refresh(); copyText(claudeLine(state.settings.claudeKey), 'Key copied. Paste it to Claude once'); };
  if ($('cl-copy')) $('cl-copy').onclick = () => copyText(claudeLine(k), 'Key copied. Paste it to Claude once');
  if ($('cl-new')) $('cl-new').onclick = () => confirmSheet('Make a new key?', 'The old key stops working right away. Paste the new one to Claude afterwards.', 'New key', async () => {
    await bridge.remove(k); state.settings.claudeKey = newKey(); commit('New key made', { undoable: false }); bridge.refresh(); copyText(claudeLine(state.settings.claudeKey), 'New key copied. Paste it to Claude');
  });
  if ($('cl-off')) $('cl-off').onclick = () => confirmSheet('Turn off Claude access?', 'This deletes the copy Claude reads. Claude can’t see or change your quests until you turn it on again with a new key.', 'Turn off', async () => {
    await bridge.remove(k); delete state.settings.claudeKey; commit('Claude access off', { undoable: false }); bridge.refresh();
  });
}
route();
committed = JSON.stringify(state);
// Close out days that have ended. The cloud copy comes first (if it answers in
// time), so a quest finished on another device isn't counted as missed here.
const atMost = (p, ms) => Promise.race([p, new Promise(r => setTimeout(r, ms))]);
let closing = false;
async function closeDays(synced) {
  if (closing) return;
  closing = true;
  try {
    if (state.lastDay < tday()) await atMost(synced(), 6000);
    const ev = rollover(state, now());
    if (JSON.stringify(state) !== committed) { keep(); render(); }
    ev.forEach((m, i) => setTimeout(() => toast(m), i * 2400));
    if (ev.length) celebrate();
  } finally { closing = false; }
}
let pointerOn = false;
for (const [t, on] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false]]) addEventListener(t, () => { pointerOn = on; }, true);
setInterval(() => {
  closeDays(refreshRemote);
  // keep the Now line and the countdown moving
  if (ui.tab === 'stat' && !document.hidden && !pointerOn && !qm) renderStat();
}, 60000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  render();
  if (remoteName()) closeDays(refreshRemote); else retrySync();
  const missed = notify.missedSinceLastOpen(state, itemsOn);
  if (missed.length) toast(missed.length === 1 ? `Missed alert: ${missed[0].it.title}` : `Missed ${missed.length} alerts`);
});

function startSync() {
  return connectRemote(() => state, merged => {
    const r = migrate(merged);
    if (!r) return;
    state = r;
    pickBonus(state, tday());
    keep();
    render();
  }).then(ok => { if (ok) render(); return ok; });
}
// Opened offline, or the connection dropped: try again when it's back.
let retryTimer, retryIn = 15000, starting = null;
const connectSync = () => starting ||= startSync().then(ok => {
  clearTimeout(retryTimer);
  if (ok || !syncError()) syncReady();
  if (ok) retryIn = 15000;
  else if (syncError()) { retryTimer = setTimeout(connectSync, retryIn); retryIn = Math.min(retryIn * 2, 300000); }
  return ok;
}).finally(() => { starting = null; });
function retrySync() {
  if (!remoteName() && syncError()) connectSync().then(() => closeDays(async () => {}));
  else closeDays(refreshRemote);
}
addEventListener('online', retrySync);
const firstConnect = connectSync();
atMost(firstConnect, 6000).then(() => closeDays(async () => {})).then(() => sweepFiles(new Set([...state.items, ...drafts].flatMap(i => i.files || []).concat(capFiles, sheetFiles).map(f => f.id))));
firstConnect.then(ok => {
  const n = signInResult();
  if (!n) return;
  if (n.error) signInHelp(n.error);
  else { syncInfo = null; renderSetup(); toast(ok ? 'Signed in. Sync is on' : 'Signed in'); }
});

// ---------- sync settings ----------
const SIGNIN_HELP = {
  'auth/unauthorized-domain': 'This site isn’t on the allowed list yet. In Firebase: Authentication → Settings → Authorized domains → add jdeibler899-wq.github.io.',
  'auth/operation-not-allowed': 'Google sign-in is turned off. In Firebase: Authentication → Sign-in method → Google → Enable → Save.',
  'auth/configuration-not-found': 'Authentication isn’t set up yet. In Firebase: Build → Authentication → Get started, then enable Google.',
  'auth/popup-blocked': 'The browser blocked the sign-in window. Allow pop-ups for this site and try again.',
  'auth/popup-closed-by-user': 'The sign-in window was closed before it finished. Try again.',
  'auth/cancelled-popup-request': 'Another sign-in window was already open. Try again.',
  'auth/network-request-failed': 'Couldn’t reach Google. Check the connection, or turn off a blocker for this site, and try again.',
  'auth/internal-error': 'Google returned an internal error. Reload and try again.',
  'google/access_denied': 'Sign-in was cancelled on the Google page. Try again.',
  'google/state': 'The answer from Google didn’t match this device (it may have opened in a different browser). Tap Sign in with Google again from here.',
  'auth/invalid-credential': 'Firebase didn’t accept the Google sign-in. Reload and try again.',
  'not-found': 'Signed in, but there’s no database yet. In Firebase: Build → Firestore Database → Create database, then publish the rules.',
  'failed-precondition': 'Signed in, but the database isn’t ready. In Firebase: Build → Firestore Database → Create database, then publish the rules.',
  'permission-denied': 'Signed in, but the database refused access. In Firebase: Firestore Database → Rules → paste firestore.rules → Publish.',
};
function signInHelp(e) {
  const code = e?.code || '';
  openSheet(`<h2>Sign-in problem</h2><div class="note">${esc(SIGNIN_HELP[code] || 'Sign-in didn’t finish.')}</div>
    <div class="meta">Error code: ${esc(code || e?.message || 'unknown')}</div>
    <div class="btns"><button class="btn pri wide" value="cancel">OK</button></div>`);
}
let syncInfo = null;
async function renderSync() {
  const box = $('sync-box');
  if (!box) return;
  if (window.claude?.use) {
    box.innerHTML = `<div class="meta" style="margin:0">This preview saves to your Claude account. Cross-device sync with the iPhone app runs in the web app at its own address.</div>`;
    return;
  }
  const cfg = await firebaseConfig();
  if (!cfg) {
    box.innerHTML = `<div class="meta" style="margin:0 0 8px">Sync isn’t set up yet. Paste your Firebase web config here once (see the README).</div>
      <textarea id="fb-cfg" aria-label="Firebase config" style="min-height:90px;font-size:13px;border-color:var(--c3)" placeholder="const firebaseConfig = { apiKey: ..., projectId: ... }"></textarea>
      <div class="btns" style="margin-top:8px"><button class="btn out" type="button" id="fb-save">Save config</button></div>`;
    $('fb-save').onclick = () => {
      try { setFirebaseConfig($('fb-cfg').value); toast('Config saved. Reloading'); setTimeout(() => location.reload(), 600); }
      catch { toast('That doesn’t look like a Firebase config'); }
    };
    return;
  }
  syncInfo ||= await syncUser().catch(() => ({ available: false }));
  const u = syncInfo.user;
  box.innerHTML = u
    ? `<div class="row"><div><div class="ttl" style="font-size:17px">${esc(u.name || u.email || 'Signed in')}</div><div class="meta">${esc(u.email || '')} · ${remoteName() === 'firebase' ? 'sync on' : 'connecting…'}</div></div><button class="btn" type="button" id="fb-out">Sign out</button></div>`
    : `<div class="meta" style="margin:0 0 8px">Sign in to sync this device with your other devices and the iPhone app.</div>
       <div class="btns"><button class="btn pri" type="button" id="fb-google">Sign in with Google</button></div>`;
  if ($('fb-google')) $('fb-google').onclick = async () => {
    try { await signIn('google'); syncInfo = null; const ok = await connectSync(); renderSetup(); if (ok) toast('Signed in. Sync is on'); else signInHelp(syncError()); }
    catch (e) { console.warn(e); signInHelp(e); }
  };
  if ($('fb-out')) $('fb-out').onclick = async () => { await signOutSync(); syncInfo = null; toast('Signed out. Saving on this device only'); renderSetup(); };
}

// ---------- Google Calendar sync ----------
// Runs while the app is open and Google's hour-long token is still good;
// after that, one tap on "Connect" gets a new one.
let gBusy = false, gTimer = null, gMsg = '';
function gcalSoon(ms = 4000) {
  if (!state.gcal?.on || gBusy || !savedToken()) return;
  clearTimeout(gTimer); gTimer = setTimeout(() => gcalRun(false), ms);
}
async function gcalRun(manual, token = savedToken()) {
  await atMost(firstSync, 8000);
  if (gBusy || !state.gcal?.on) return;
  if (!token) { if (manual) toast('Tap Connect to sign in to Google again'); renderGcal(); return; }
  gBusy = true; gMsg = 'Syncing…'; renderGcal();
  try {
    const n = await gcalSync(token, () => state, {
      today: tday(),
      mkItem: f => ({ id: uid(), title: f.title, type: 'event', region: sortInput(f.title, now())[0]?.region || 'self', date: f.date, time: f.time, dur: f.dur, ...(f.days ? { days: f.days } : {}), notes: f.notes, place: f.place, done: false, created: Date.now() }),
    });
    gMsg = n.sent || n.got || n.removed ? `Synced: ${n.sent} sent, ${n.got} received${n.removed ? `, ${n.removed} removed` : ''}` : 'Up to date';
    if (n.refused) gMsg += `. ${n.refused} belong to someone else, so Google kept its own version`;
    if (!(n.sent || n.got || n.removed)) keep();
    else { gBusy = false; commit(manual ? gMsg : null, { undoable: false }); }
  } catch (e) {
    console.warn(e);
    if (e instanceof AuthError) { forgetToken(); gMsg = 'Google sign-in expired. Tap Connect.'; }
    else gMsg = e.code === 'gcal/forbidden' ? 'Google refused. Is the Calendar API turned on for the project?' : `Sync failed: ${e.message}`;
    if (manual) toast(gMsg);
  }
  gBusy = false; renderGcal();
}
function renderGcal() {
  const box = $('gcal-box');
  if (!box) return;
  const g = state.gcal || {};
  if (window.claude?.use) { box.innerHTML = '<div class="meta" style="margin:0">Google Calendar sync runs in the web app at its own address.</div>'; return; }
  const live = !!savedToken();
  const last = g.last ? new Date(g.last).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  box.innerHTML = g.on
    ? `<div class="row"><div><div class="ttl" style="font-size:17px">${live ? 'Connected' : 'Needs a quick sign-in'}</div><div class="meta">${esc(gMsg || (last ? `Last sync ${last}` : ''))}</div></div>
         <div class="btns">${live ? '<button class="btn out" type="button" id="g-now">Sync now</button>' : '<button class="btn pri" type="button" id="g-conn">Connect</button>'}<button class="btn" type="button" id="g-off">Turn off</button></div></div>
       <div class="row" style="padding:10px 0 0"><div><div class="ttl">Send quests too</div><div class="meta">Main and side quests. Off sends only events and reminders.</div></div><button class="pill ${g.quests !== false ? 'on' : ''}" type="button" id="g-q" aria-pressed="${g.quests !== false}">${g.quests !== false ? 'On' : 'Off'}</button></div>
       <div class="row" style="padding:10px 0 0"><div><div class="ttl">Send undated quests and reminders</div><div class="meta">Open ones with no day show as all-day items on today and move forward each day.</div></div><button class="pill ${g.undated !== false ? 'on' : ''}" type="button" id="g-u" aria-pressed="${g.undated !== false}">${g.undated !== false ? 'On' : 'Off'}</button></div>
       <div class="meta" style="margin-top:8px">Syncs a few seconds after any change, and every 5 minutes, while the app is open, covering 30 days back and 4 months ahead. Google signs the app out after about an hour, so tap Connect when it asks. Deleting an event on either side deletes it on both.</div>`
    : `<div class="meta" style="margin:0 0 8px">Keep your Google Calendar and this app in step. Events you add in Google show up here, and your dated quests and events show up in Google. Uses your main calendar.</div>
       <div class="btns"><button class="btn pri" type="button" id="g-conn">Connect Google Calendar</button></div>`;
  const conn = $('g-conn');
  if (conn) conn.onclick = async () => {
    try {
      const t = await connectGoogleCalendar();
      state.gcal ||= { map: {} }; state.gcal.on = true; keep();
      gMsg = ''; await gcalRun(true, t);
    } catch (e) { console.warn(e); gMsg = SIGNIN_HELP[e.code] || (e.code === 'gcal/no-token' ? 'Google gave no calendar access. Try again and tick the calendar box.' : `Couldn’t connect: ${e.message}`); toast(gMsg); renderGcal(); }
  };
  if ($('g-now')) $('g-now').onclick = () => gcalRun(true);
  if ($('g-off')) $('g-off').onclick = () => { state.gcal.on = false; forgetToken(); gMsg = ''; keep(); renderGcal(); toast('Google Calendar sync is off. Nothing was deleted'); };
  if ($('g-u')) $('g-u').onclick = () => { state.gcal.undated = state.gcal.undated === false; keep(); renderGcal(); gcalSoon(500); };
  if ($('g-q')) $('g-q').onclick = () => { state.gcal.quests = state.gcal.quests === false; keep(); renderGcal(); gcalSoon(500); };
}
gcalSoon(2500);
setInterval(() => { if (!document.hidden) gcalSoon(500); }, 5 * 60000);

if ('serviceWorker' in navigator && !window.claude?.use && location.protocol === 'https:') {
  // Check for a new version on every load and switch to it right away.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}
}
