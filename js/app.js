import { dayKey, addDays, fromKey, weekStart, fmtDay, fmtTime, fmtHour, dowName, pad } from './dates.js';
import { sortInput, parseChunk } from './parser.js';
import { RULES, TYPES, newState, levelInfo, missCost, complete, habitCheck, fortify, rollover, weekReport, weekSummaryText, today, isOverdue, pickBonus, DEFAULT_REGIONS, areaName, itemsOn, reschedule, comingUp } from './game.js';
import { VIEWS, viewDays, viewTitle, step, hourRange, lanes, toMin, longDay } from './planner.js';
import { mapsUrl, attachPlaceBox } from './places.js';
import * as notify from './notify.js';
import { smoothTyping } from './type.js';
import { describe as repeatText, track, grid, cleanRule, occursOn } from './repeat.js';
import { undoStep } from './undo.js';
import { RECORDS } from './sync.js';
import * as lists from './lists.js';
import { loadLocal, save, adopt, connectRemote, refreshRemote, remoteName, syncUser, signIn, signOutSync, firebaseConfig, setFirebaseConfig, syncError, firebaseHandle, signInResult } from './store.js';
import { mountInbox, inboxKeyFromHash } from './inbox.js';
import { mountClaude, newKey } from './claude.js';
import { toICS, fromICS } from './ics.js';
import { sync as gcalSync, AuthError } from './gcal.js';
import { savedToken, forgetToken, connectGoogleCalendar } from './gcal-auth.js';
import { parseLinks, linksText, linkButtons, LINK_PRESETS, storeFile, dropFile, sweepFiles, openFile, sizeText } from './links.js';
import { sfx, setSound, buzz, rankFor } from './feel.js';
import { LOGOS, ICON } from './logos.js';

{
// ---------- state ----------
let state = migrate(loadLocal()) || newState();
adopt(state);                  // filling in defaults is not an edit
const ui = { tab: 'today', finished: false, view: 'day', day: null, more: new Set() };

function migrate(s) {
  if (!s || s.v !== 1) return null;
  const base = newState();
  s.settings = { ...base.settings, ...s.settings };
  if (!Array.isArray(s.settings.regions) || !s.settings.regions.length) s.settings.regions = DEFAULT_REGIONS.map(r => ({ ...r }));
  s.settings.notify ||= { on: false, lead: 10 };
  s.stats = { ...base.stats, ...s.stats };
  s.gcal ||= { map: {} }; s.gcal.map ||= {};
  s.items ||= []; s.habits ||= []; s.lists ||= []; s.listItems ||= []; s.suggestions ||= []; s.history ||= {}; s.log ||= [];
  return s;
}

// sync status, read by Settings
let syncInfo = null, gBusy = false, gTimer = null, gProblem = '';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const now = () => new Date();
const tday = () => today(state, now());
const byTime = (a, b) => (a.time || '00:00').localeCompare(b.time || '00:00');
const regionName = id => { const r = state.settings.regions.find(x => x.id === id); return r ? areaName(r) : ''; };
const isQuest = it => it.type === 'main' || it.type === 'side';
const find = id => state.items.find(i => i.id === id);
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const options = (list, cur) => list.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(cur ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('');
const typeOptions = cur => options(Object.entries(TYPES).filter(([k]) => k !== 'review' || cur === 'review'), cur);
const areaOptions = cur => options([['', 'No area'], ...state.settings.regions.map(r => [r.id, areaName(r)])], cur);
const placeLink = (place, geo) => place ? `<a class="ext" href="${esc(mapsUrl(place, geo))}" target="_blank" rel="noopener" aria-label="Open ${esc(place)} in Apple Maps" title="${esc(geo?.addr || 'Open in Apple Maps')}">${ICON.pin}<span>${esc(place)}</span></a>` : '';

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
  const big = milestone();
  if (msg || big) toast([msg, big].filter(Boolean).join('. '), undoable && undoStack.length ? undo : null, go);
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

// Big moments since the last look: a raid, a new level, a perk earned.
let seen = null;
function marks() {
  return { level: levelInfo(state.stats.xp).level, raids: state.log.filter(l => l.kind === 'raid').length, perks: state.habits.filter(h => h.earned).length };
}
function milestone() {
  const m = marks(), was = seen;
  seen = m;
  if (!was) return '';
  if (m.raids > was.raids) { sfx('alarm'); buzz([80, 60, 80]); return `Raid: you lost ${RULES.raidHappiness} happiness and a quarter of your scrip`; }
  if (m.level > was.level) { sfx('level'); buzz([20, 40, 20, 40, 60]); return `Level ${m.level} reached: ${rankFor(m.level)}`; }
  if (m.perks > was.perks) {
    const h = state.habits.filter(x => x.earned).sort((a, b) => (b.earned > a.earned ? 1 : -1))[0];
    sfx('perk'); return h ? `Perk earned: ${h.perk}` : '';
  }
  return '';
}

// ---------- feedback ----------
let toastTimer;
function toast(msg, onUndo = null, go = null) {
  const t = $('toast');
  t.innerHTML = `<span>${esc(msg)}</span>${go ? `<button type="button" class="go">${esc(go.label)}</button>` : ''}${onUndo ? '<button type="button" class="undo">Undo</button>' : ''}`;
  if (onUndo) t.querySelector('.undo').onclick = () => { t.classList.remove('on'); onUndo(); };
  if (go) t.querySelector('.go').onclick = () => { t.classList.remove('on'); go.fn(); };
  t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), onUndo || go ? 6000 : 3000);
}
function blip(up = true) {
  if (state.settings.haptics) buzz(up ? 18 : [10, 40, 10]);
  sfx(up ? 'done' : 'undo');
}
const rewardText = r => 'Finished. ' + ([r.xp && `${r.xp} XP`, r.scrip && `${r.scrip} scrip`, r.happy && `${r.happy} happiness`].filter(Boolean).join(', ') || 'No points') + ' earned';

// ---------- pages and links ----------
// The page, the calendar view and day, and "Show finished" live in the address,
// so a view survives a refresh and can be shared: #calendar?view=week&day=2026-12-26
const TABS = ['today', 'upcoming', 'calendar', 'lists', 'progress', 'settings'];
const OLD_TABS = { stat: 'today', add: 'today', cal: 'calendar', data: 'progress', setup: 'settings' };
const VIEW_KEY = 'outpost-cal-view';
const readView = () => { try { return localStorage.getItem(VIEW_KEY); } catch { return null; } };
const calHash = (view, day) => `#calendar?view=${view}&day=${day}`;
function readHash() {
  const [name, query] = location.hash.slice(1).split('?');
  const q = new URLSearchParams(query || '');
  ui.tab = TABS.includes(name) ? name : OLD_TABS[name] || 'today';
  ui.finished = ui.tab === 'today' && q.get('finished') === '1';
  ui.list = ui.tab === 'lists' ? q.get('list') : null;
  if (ui.tab !== 'calendar') return;
  const known = v => VIEWS.some(([id]) => id === v);
  ui.view = [q.get('view'), readView()].find(known) || 'day';
  const d = q.get('day') || '';
  ui.day = /^\d{4}-\d{2}-\d{2}$/.test(d) && dayKey(fromKey(d)) === d ? d : tday();
  try { localStorage.setItem(VIEW_KEY, ui.view); } catch {}
}
function route() {
  const was = ui.tab;
  closeMenu();
  if (ed && !ed.dialog) saveEditor();
  readHash();
  for (const p of document.querySelectorAll('.page')) p.classList.toggle('on', p.dataset.tab === ui.tab);
  for (const a of document.querySelectorAll('.tabs a')) {
    if (a.dataset.tab === ui.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  render();
  if (was === ui.tab && ui.shown) return;
  ui.shown = true;
  sfx('tab');
  // open the calendar at the current time when it sits below the fold
  const line = ui.tab === 'calendar' && document.querySelector('.now-line');
  const y = line ? line.getBoundingClientRect().top + scrollY : 0;
  scrollTo(0, y > innerHeight - 120 ? y - innerHeight / 3 : 0);
}
function render() {
  const s = state.settings, root = document.documentElement;
  if (root.dataset.theme !== s.theme) {
    root.dataset.theme = s.theme;
    try { localStorage.setItem('outpost-theme', s.theme); } catch {}
  }
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--bg').trim();
  notify.schedule(state, itemsOn, fmtTime);
  setSound(s.sound);
  bridge?.refresh();
  ({ today: renderToday, upcoming: renderUpcoming, calendar: renderCalendar, lists: renderLists, progress: renderProgress, settings: renderSettings })[ui.tab]();
}

// ---------- quest rows ----------
// The whole row opens the quest; the checkbox, links and Move sit above that.
function row(it, { time = '', next = '', move = null } = {}) {
  if (ed && !ed.dialog && ed.id === it.id && ed.occ === (it.occ || null)) return '<div class="edit-host"></div>';
  const t = it.repeat && track(it, tday());
  const area = regionName(it.region);
  return `<div class="row t-${esc(it.type)} ${it.done ? 'done' : ''} ${next ? 'next' : ''}" data-id="${esc(it.id)}"${it.occ ? ` data-occ="${it.occ}"` : ''}>
    <span class="r-time">${esc(time)}</span>
    ${it.type === 'review' || it.occ > tday() ? '<span></span>' : `<button class="chk" type="button" data-act="done" aria-pressed="${!!it.done}" aria-label="Finished: ${esc(it.title)}">${ICON.check}</button>`}
    <span class="r-main"><button class="op" type="button" data-act="edit">${esc(it.title)}</button>${next ? `<span class="r-next">${esc(next)}</span>` : ''}${it.repeat ? `<span class="r-ic" title="${esc(repeatText(it.repeat, it.date) + (t.streak > 1 ? `, ${t.streak} in a row` : ''))}">${ICON.repeat}</span>` : ''}${it.files?.length ? `<span class="r-ic" title="${plural(it.files.length, 'file')} attached">${ICON.clip}</span>` : ''}${placeLink(it.place, it.geo)}${linkButtons(it.links)}</span>
    ${move ? `<button class="btn move" type="button" data-act="move" data-day="${move}">Move to ${move === tday() ? 'today' : 'tomorrow'}</button>` : ''}
    <span class="r-type">${ui.bonusId === it.id ? 'Bonus quest' : it.type === 'review' ? '' : esc(TYPES[it.type])}</span><span class="r-area">${esc(area)}</span>${ICON.chevron}</div>`;
}
const section = (title, body, action = '') => `<section><div class="sec-h"><h2>${title}</h2>${action}</div>${body}</section>`;
const rows = html => `<div class="rows">${html}</div>`;
// Long lists show the first few, with a button for the rest.
function capped(key, list, max, draw) {
  const all = ui.more.has(key) || list.length <= max + 1;
  return (all ? list : list.slice(0, max)).map(draw).join('') +
    (list.length > max + 1 ? `<button type="button" class="btn more" data-act="more" data-key="${key}">Show ${all ? 'less' : 'more'}</button>` : '');
}

// Minutes into the game day: after midnight but before the day ends counts as late evening.
function nowMins(day) {
  const n = now();
  return n.getHours() * 60 + n.getMinutes() + (dayKey(n) === day ? 0 : 24 * 60);
}
function untilText(mins) {
  if (mins < 1) return 'now';
  if (mins < 60) return `in ${mins} min`;
  const h = Math.floor(mins / 60), m = mins % 60;
  return `in ${h} hr${m ? ` ${m} min` : ''}`;
}

// ---------- Today ----------
// Everything about the day, split once: late, still to come, and finished or past.
function dayPlan(day) {
  const mins = nowMins(day);
  const list = itemsOn(state, day);
  const bonus = state.bonus?.day === day && state.bonus.accepted && find(state.bonus.itemId);
  ui.bonusId = bonus ? bonus.id : null;
  if (bonus && !list.includes(bonus) && (!bonus.done || bonus.doneDay === day)) list.push(bonus);
  const older = state.items.filter(i => isOverdue(i, day)).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const finishedElse = state.items.filter(i => !i.repeat && i.done && i.doneDay === day && !list.includes(i));
  const past = i => i.time && toMin(i.time) < mins - 5;
  const late = [...older, ...list.filter(i => !i.done && i.type !== 'event' && past(i)).sort(byTime)];
  const over = [...list.filter(i => i.done || (i.type === 'event' && i.time && toMin(i.time) + (i.dur || 60) < mins)), ...finishedElse].sort(byTime);
  const open = list.filter(i => !late.includes(i) && !over.includes(i))
    .sort((a, b) => (!a.time - !b.time) || byTime(a, b) || ((a.type !== 'main') - (b.type !== 'main')));
  const next = open.find(i => i.time && toMin(i.time) >= mins - 5) || null;
  return { late, over, open, next, mins };
}
const undatedQuests = () => state.items.filter(i => i.type !== 'review' && !i.repeat && !i.done && !i.date && i.id !== ui.bonusId)
  .sort((a, b) => (a.type !== 'main') - (b.type !== 'main'));
const lateTime = (i, day) => i.date === day || i.occ ? fmtTime(i.time) : i.date === addDays(day, -1) ? 'Yesterday' : fmtDay(i.date);
const moveTo = (i, day) => i.repeat ? null : i.date < day ? day : addDays(day, 1);

function renderToday() {
  const day = tday(), p = dayPlan(day);
  $('title').textContent = longDay(day);
  const review = state.items.filter(i => i.type === 'review');
  const line = i => row(i, { time: i.time ? fmtTime(i.time) : 'Any time', next: i === p.next ? untilText(toMin(i.time) - p.mins) : '' });
  let html = '';
  if (p.late.length) html += section('Late', rows(capped('late', p.late, 5, i => row(i, { time: lateTime(i, day), move: moveTo(i, day) }))));
  if (review.length) html += section('Needs a type', rows(capped('review', review, 3, i => row(i))));
  const toggle = p.over.length ? `<a class="btn" href="#today${ui.finished ? '' : '?finished=1'}">${ui.finished ? 'Hide' : 'Show'} finished</a>` : '';
  const shown = ui.finished ? [...p.over.map(i => row(i, { time: i.time ? fmtTime(i.time) : '' })), ...p.open.map(line)] : p.open.map(line);
  html += section('Today', shown.length ? rows(shown.join('')) : `<p class="empty">${p.over.length ? 'Nothing left today' : 'Nothing planned today'}</p>`, toggle);
  if (state.habits.length) html += section('Habits', `<div class="checks">${state.habits.map(h => {
    const on = h.days.includes(day);
    return `<button type="button" class="check" data-act="habit" data-hid="${esc(h.id)}" data-day="${day}" aria-pressed="${on}"><span class="box">${ICON.check}</span>${esc(h.name)}</button>`;
  }).join('')}</div>`);
  const undated = undatedQuests();
  withEditor(() => {
    $('list').innerHTML = html;
    $('undated').innerHTML = undated.length ? section('No date', rows(capped('undated', undated, 6, i => row(i)))) : '';
  });
  inbox.refresh();
}

// ---------- Upcoming ----------
function renderUpcoming() {
  $('title').textContent = 'Upcoming';
  const t = tday(), days = comingUp(state, t);
  const name = k => k === addDays(t, 1) ? 'Tomorrow' : longDay(k);
  const all = ui.more.has('upcoming') || days.length <= 11;
  const html = (all ? days : days.slice(0, 10)).map(d => section(name(d.day), rows(d.items.map(i => row(i, { time: i.time ? fmtTime(i.time) : 'Any time' })).join('')))).join('')
    + (days.length > 11 ? `<button type="button" class="btn more" data-act="more" data-key="upcoming">Show ${all ? 'less' : 'more'}</button>` : '');
  $('coming').innerHTML = html || '<p class="empty">Nothing coming up</p>';
}

// ---------- Lists ----------
const listHash = id => `#lists?list=${id}`;
const currentList = () => {
  const all = lists.listsInOrder(state);
  return all.find(l => l.id === ui.list) || all.find(l => l.id === readList()) || all[0] || null;
};
const LIST_KEY = 'outpost-list';
const readList = () => { try { return localStorage.getItem(LIST_KEY); } catch { return null; } };

function renderLists() {
  $('title').textContent = 'Lists';
  const all = lists.listsInOrder(state), list = currentList();
  if (list) try { localStorage.setItem(LIST_KEY, list.id); } catch {}
  $('list-bar').classList.toggle('hide', !list);
  $('list-add').classList.toggle('hide', !list);
  $('list-first').classList.toggle('hide', !!list);
  $('list-tabs').innerHTML = all.map(l => `<a href="${listHash(l.id)}"${l.id === list?.id ? ' aria-current="true"' : ''}>${esc(l.name)}</a>`).join('');
  if (!list) { $('list-body').innerHTML = ''; return; }
  const items = lists.entries(state, list.id), checked = items.filter(i => i.done).length;
  const line = i => `<div class="li ${i.done ? 'done' : ''}" data-entry="${esc(i.id)}"><label><input type="checkbox" ${i.done ? 'checked' : ''}><span class="box">${ICON.check}</span><span class="li-t">${esc(i.text)}</span></label><button type="button" class="btn icon plain" data-act="entry-del" aria-label="Delete ${esc(i.text)}" title="Delete">${ICON.close}</button></div>`;
  const open = items.length - checked;
  $('list-body').innerHTML = (items.length ? rows(items.map(line).join('')) : '<p class="empty">Nothing on this list</p>') +
    `<div class="btns list-acts">
      ${open ? `${navigator.share ? '<button type="button" class="btn" data-act="list-share" title="Send to Notes, Messages and other apps">Share list</button>' : ''}<button type="button" class="btn" data-act="list-copy" title="One item per line, to paste into Reminders or Notes">Copy list</button>` : ''}
      ${checked ? '<button type="button" class="btn" data-act="list-clear">Clear checked</button>' : ''}
      <button type="button" class="btn" data-act="list-rename">Rename list</button>
      <button type="button" class="btn danger" data-act="list-delete">Delete list</button></div>`;
}
function listSheet(list) {
  openSheet(`<h2>${list ? 'Rename list' : 'New list'}</h2>
    <label class="f"><span>Name</span><input type="text" name="name" required maxlength="40" autocomplete="off" value="${esc(list?.name || '')}"></label>
    <div class="btns"><button class="btn pri" value="save">${list ? 'Rename list' : 'Create list'}</button><button class="btn" value="cancel" formnovalidate>Cancel</button></div>`,
  (v, d) => (list ? renameTo(list.id, d.name) : createList(d.name)));
}
function renameTo(id, name) { if (lists.renameList(state, id, name)) commit('List renamed'); }
function createList(name) {
  const l = lists.addList(state, name);
  if (!l) return;
  commit(null);
  location.hash = listHash(l.id);
}
$('list-new').onclick = () => listSheet(null);
$('list-first').onsubmit = e => { e.preventDefault(); createList($('list-name').value); $('list-name').value = ''; };
$('list-add').onsubmit = e => {
  e.preventDefault();
  const list = currentList(), box = $('list-text');
  if (list && lists.addEntries(state, list.id, box.value)) { box.value = ''; commit(null); }
  box.focus();
};
$('list-body').addEventListener('change', e => {
  const id = e.target.closest('[data-entry]')?.dataset.entry;
  if (id && lists.toggleEntry(state, id)) { blip(e.target.checked); commit(null); }
});

// ---------- Calendar ----------
const TYPE_ORDER = { main: 0, side: 1, event: 2, reminder: 3 };
const tip = i => esc([i.title, TYPES[i.type], i.time && fmtTime(i.time), regionName(i.region)].filter(Boolean).join(', '));
const data = i => `data-id="${esc(i.id)}"${i.occ ? ` data-occ="${i.occ}"` : ''}`;
const chip = i => `<button type="button" class="chip t-${esc(i.type)} ${i.done ? 'done' : ''}" ${data(i)} data-act="edit" title="${tip(i)}">${esc(i.title)}</button>`;

function renderCalendar() {
  const { view, day } = ui, t = tday();
  $('title').textContent = viewTitle(view, day);
  $('cal-views').innerHTML = VIEWS.map(([id, name]) => `<a href="${calHash(id, day)}"${id === view ? ' aria-current="true"' : ''}>${name}</a>`).join('');
  $('cal-today').disabled = day === t;
  $('cal').className = `cal v-${view}`;
  const days = viewDays(view, day);
  $('cal-grid').innerHTML = view === 'month' ? monthHtml(days, day, t) : plannerHtml(days, view, t);
  renderCalSide(t, days);
}
function monthHtml(days, day, t) {
  const month = day.slice(0, 7), MAX = 4;
  return `<div class="month">${days.slice(0, 7).map(k => `<div class="wd">${dowName(k)}</div>`).join('')}${days.map(k => {
    const its = itemsOn(state, k).sort((a, b) => a.done - b.done || TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || byTime(a, b));
    const n = its.length > MAX ? MAX - 1 : MAX;
    return `<div class="cell ${k.slice(0, 7) === month ? '' : 'out'}"><a class="num" href="${calHash('day', k)}"${k === t ? ' aria-current="date"' : ''} aria-label="${esc(longDay(k))}, ${plural(its.length, 'item')}">${+k.slice(8)}</a>
      <div class="chips">${its.slice(0, n).map(chip).join('')}${its.length > n ? `<span class="rest">${its.length - n} more</span>` : ''}</div></div>`;
  }).join('')}</div>`;
}
const HOUR = 48; // px per hour; css/app.css draws the lines to match
function plannerHtml(days, view, t) {
  const per = days.map(k => itemsOn(state, k).sort(byTime));
  const n = now(), nowDay = dayKey(n), mins = n.getHours() * 60 + n.getMinutes();
  const [from, to] = hourRange(per.flat().filter(i => i.time), days.includes(nowDay) ? [mins] : []);
  const y = m => (m - from * 60) * HOUR / 60;
  const heads = view === 'day' ? '' : `<div class="heads"><span></span>${days.map(k => `<a href="${calHash('day', k)}"${k === t ? ' aria-current="date"' : ''} aria-label="${esc(longDay(k))}">${dowName(k)} ${+k.slice(8)}</a>`).join('')}</div>`;
  const loose = per.map(l => l.filter(i => !i.time)), MAX = 4;
  const any = loose.some(l => l.length) ? `<div class="any"><span class="hr">Any time</span>${loose.map((l, i) => `<div>${l.slice(0, view === 'day' ? 99 : MAX).map(chip).join('')}${view !== 'day' && l.length > MAX ? `<a class="rest" href="${calHash('day', days[i])}">${l.length - MAX} more</a>` : ''}</div>`).join('')}</div>` : '';
  const hours = Array.from({ length: to - from }, (_, i) => `<span class="hr" style="top:${i * HOUR}px">${i ? fmtHour(from + i).replace(':00', '') : ''}</span>`).join('');
  const cols = days.map((k, i) => `<div class="day-col" data-act="slot" data-day="${k}" data-from="${from}" title="Add a quest here">${lanes(per[i].filter(x => x.time)).map(b => {
    const h = (b.end - b.start) * HOUR / 60 - 2, lines = Math.max(1, Math.floor((h - 6) / 18)), clock = lines > 1 && b.lanes === 1;
    return `<button type="button" class="block t-${esc(b.it.type)} ${b.it.done ? 'done' : ''} ${lines === 1 ? 'short' : ''}" ${data(b.it)} data-act="edit" title="${tip(b.it)}" style="top:${y(b.start)}px;height:${h}px;left:${100 * b.lane / b.lanes}%;width:calc(${100 / b.lanes}% - 3px)"><span class="b-t" style="--lines:${lines - clock}">${esc(b.it.title)}</span>${clock ? `<span class="b-h">${esc(fmtTime(b.it.time))}</span>` : ''}</button>`;
  }).join('')}${k === nowDay ? `<i class="now-line" style="top:${y(mins)}px"></i>` : ''}</div>`).join('');
  return `<div class="planner" style="--n:${days.length}">${heads}${any}<div class="hours" style="height:${(to - from) * HOUR}px"><div class="gutter">${hours}</div>${cols}</div></div>`;
}
// Beside the grid: what's late (unless the grid shows it) and what has no day yet.
function renderCalSide(t, days) {
  const late = dayPlan(t).late.filter(i => !days.includes(i.occ || i.date)), undated = undatedQuests();
  const line = i => `<div class="mini t-${esc(i.type)}" ${data(i)}><button class="chk" type="button" data-act="done" aria-pressed="false" aria-label="Finished: ${esc(i.title)}">${ICON.check}</button><button class="op" type="button" data-act="edit" title="${tip(i)}">${esc(i.title)}</button>${ICON.chevron}</div>`;
  $('cal-side').innerHTML = (late.length ? section('Late', rows(capped('late', late, 5, line))) : '') + (undated.length ? section('No date', rows(capped('undated', undated, 6, line))) : '');
}
$('cal-prev').onclick = () => { location.hash = calHash(ui.view, step(ui.view, ui.day, -1)); };
$('cal-next').onclick = () => { location.hash = calHash(ui.view, step(ui.view, ui.day, 1)); };
$('cal-today').onclick = () => { location.hash = calHash(ui.view, tday()); };
$('cal-add').onclick = () => newQuest({ date: ui.view === 'day' ? ui.day : tday() });
$('today-add').onclick = () => newQuest();
$('up-add').onclick = () => newQuest({ date: addDays(tday(), 1) });

// ---------- Progress ----------
// One row per habit or repeating quest: this week's seven days as squares.
function weekRow({ title, note, attrs, cells, open }) {
  return `<div class="wk" ${attrs}><button type="button" class="op" data-act="${open}">${esc(title)}</button><span class="wk-n">${esc(note)}</span><div class="sq">${cells}</div>${ICON.chevron}</div>`;
}
function happyChart(r) {
  const W = matchMedia('(max-width:760px)').matches ? 360 : 640, H = 170, L = 0, B = 24, x = i => L + 14 + i * (W - 2 * L - 28) / 6, y = v => 12 + (H - B - 24) * (1 - v / 100);
  const pts = r.happy.map((v, i) => v == null ? null : { x: x(i), y: y(v), v, d: r.days[i] });
  const runs = [];
  pts.forEach((p, i) => { if (p) (pts[i - 1] ? runs.at(-1) : (runs.push([]), runs.at(-1))).push(p); });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Happiness this week: ${esc(pts.filter(Boolean).map(p => `${fmtDay(p.d)} ${p.v}`).join(', '))}">
    ${[0, 50, 100].map(v => `<line x1="${L}" x2="${W - L}" y1="${y(v)}" y2="${y(v)}" class="gl"/>`).join('')}
    ${runs.filter(g => g.length > 1).map(g => `<polyline points="${g.map(p => `${p.x},${p.y}`).join(' ')}"/>`).join('')}
    ${pts.filter(Boolean).map(p => `<g><title>${esc(fmtDay(p.d))}: ${p.v}</title><rect x="${p.x - 5}" y="${p.y - 5}" width="10" height="10"/><rect class="hit" x="${p.x - 25}" y="0" width="50" height="${H}"/></g>`).join('')}
    ${r.days.map((d, i) => `<text x="${x(i)}" y="${H - 4}">${dowName(d)}</text>`).join('')}</svg>`;
}
function renderProgress() {
  $('title').textContent = 'Progress';
  const r = weekReport(state, now()), s = state.stats, lv = levelInfo(s.xp), day = r.day;
  const bar = (v, max, label) => `<progress value="${v}" max="${max}" aria-label="${esc(label)}"></progress>`;
  const b = state.bonus?.day === day && !state.bonus.accepted && find(state.bonus.itemId);
  const stat = (name, val, mid = '', act = '') => `<div class="stat"><span>${name}</span><b>${val}</b>${mid}${act}</div>`;
  const short = s.scrip < RULES.fortifyCost;
  const stats = stat(`Level ${lv.level}`, esc(rankFor(lv.level)), bar(lv.into, lv.need, `${lv.into} of ${lv.need} XP`), `<span class="of">${lv.into} of ${lv.need} XP</span>`) +
    stat('<span title="Rises when a main quest is missed. A raid hits at 100">Threat</span>', s.threat, bar(s.threat, RULES.raidAt, `Threat ${s.threat} of ${RULES.raidAt}`), s.threat > 0 ? `<button type="button" class="btn" data-act="fortify" ${short ? 'disabled' : ''} title="${short ? `You need ${RULES.fortifyCost} scrip` : `Lowers threat by ${RULES.fortifyAmount}`}">Fortify for ${RULES.fortifyCost} scrip</button>` : '') +
    stat('Scrip', s.scrip) +
    (b ? `<div class="stat bonus"><span>Bonus quest</span><b>${esc(b.title)}</b><button type="button" class="btn" data-act="accept" title="${RULES.reward.bonus.xp} XP if you finish it today">Accept bonus quest</button></div>` : '');

  const head = `<div class="wk wk-h" aria-hidden="true"><span></span><span class="wk-n"></span><div class="sq">${r.days.map(d => `<i>${dowName(d)[0]}</i>`).join('')}</div><span class="ic"></span></div>`;
  const habits = state.habits.map(h => weekRow({
    title: h.name, attrs: `data-hid="${esc(h.id)}"`, open: 'habit-edit',
    note: h.earned ? `${h.perk} earned` : `${h.days.length} of ${RULES.perkDays} days to ${h.perk}`,
    cells: r.days.map(d => `<button type="button" data-act="habit" data-hid="${esc(h.id)}" data-day="${d}" aria-pressed="${h.days.includes(d)}" ${d > day ? 'disabled' : ''} aria-label="${esc(`${h.name}, ${fmtDay(d)}`)}">${ICON.check}</button>`).join(''),
  }));
  const reps = state.items.filter(i => i.repeat && i.date <= day && !(i.repeat.end && i.repeat.end < r.start));
  const repRow = it => {
    const t = track(it, day);
    return weekRow({
      title: it.title, attrs: `data-id="${esc(it.id)}"`, open: 'history', note: t.streak > 1 ? `${t.streak} in a row` : repeatText(it.repeat, it.date),
      cells: r.days.map(d => {
        if (!occursOn(it.repeat, it.date, d)) return '<i></i>';
        const on = !!it.hits?.[d];
        return `<button type="button" data-act="rep-day" data-id="${esc(it.id)}" data-occ="${d}" aria-pressed="${on}" ${d > day ? 'disabled' : ''} aria-label="${esc(`${it.title}, ${fmtDay(d)}`)}">${ICON.check}</button>`;
      }).join(''),
    });
  };
  $('p-progress').innerHTML = `<div class="two">
      <section><div class="sec-h"><h2>Happiness</h2></div><div class="big" title="A missed main quest now costs ${missCost(s.missStreak)}">${s.happiness}</div>${happyChart(r)}</section>
      <section><div class="sec-h"><h2>Your outpost</h2><button type="button" class="btn" data-act="points">How points work</button></div><div class="rows">${stats}</div></section>
    </div>
    ${section('Habits', habits.length ? rows(head + habits.join('')) : '<p class="empty">Pick something to do daily. 21 days earns a perk.</p>', `<button type="button" class="btn pri" data-act="new-habit">Add habit</button>`)}
    ${reps.length ? section('Repeating quests', rows(head + capped('reps', reps, 6, repRow))) : ''}
    ${section('This week', `<div class="week-sum"><b>${r.mains ? `${r.mainsDone} of ${plural(r.mains, 'main quest')} done` : 'No main quests'}</b><button type="button" class="btn" data-act="copy-week" title="Copies your week with a request to plan the next one, to paste into a Claude chat">${LOGOS.claude}Copy week for Claude</button></div>`)}`;
}
function pointsSheet() {
  const R = RULES.reward, line = (n, r) => `<tr><th scope="row">${n}</th><td>${r.xp}</td><td>${r.scrip || ''}</td><td>${r.happy || ''}</td><td>${r.threat || ''}</td></tr>`;
  openSheet(`<h2>How points work</h2><table><thead><tr><th scope="col">Finish a</th><th scope="col">XP</th><th scope="col">Scrip</th><th scope="col">Happiness</th><th scope="col">Threat</th></tr></thead><tbody>
      ${line('Main quest', R.main)}${line('Side quest', R.side)}${line('Bonus quest', R.bonus)}${line('Event', R.event)}${line('Reminder', R.reminder)}${line('Habit', R.habit)}</tbody></table>
    <p>A missed main quest costs ${RULES.missBase} to ${RULES.missMax} happiness and adds ${RULES.threatPerMiss} threat. Finishing it late pays half.</p>
    <p>At ${RULES.raidAt} threat a raid takes ${RULES.raidHappiness} happiness and a quarter of your scrip, and threat starts again at 0.</p>
    <div class="btns"><button class="btn" value="cancel">Close</button></div>`);
}
const planPrompt = () => weekSummaryText(state, now()) + '\n\nPlease help me plan next week: which main quests to put on which days, what to move or drop, and one or two habits to focus on. Keep it short and give me lines I can paste back into the add box, like "send report by fri 5".';

// ---------- menu: right-click or long-press a quest ----------
const hm = m => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
function moveChoices(it) {
  const day = tday(), mins = nowMins(day);
  const later = Math.min(Math.ceil((mins + 60) / 15) * 15, 23 * 60 + 45);
  let sat = addDays(day, 1); while (fromKey(sat).getDay() !== 6) sat = addDays(sat, 1);
  const out = [];
  if (mins < 23 * 60) out.push([`Move to ${fmtTime(hm(later))} today`, day, hm(later)]);
  if (it.date !== addDays(day, 1)) out.push(['Move to tomorrow', addDays(day, 1)]);
  if (it.date !== sat && sat !== addDays(day, 1)) out.push(['Move to Saturday', sat]);
  out.push([`Move to ${fmtDay(addDays(it.date > day ? it.date : day, 7))}`, addDays(it.date > day ? it.date : day, 7)]);
  if (it.date) out.push(['Remove date', null, '']);
  return out;
}
let menu = null;
function closeMenu() { menu?.el.remove(); menu = null; }
function openMenu(it, occ, x, y) {
  closeMenu();
  const moves = it.repeat ? [] : moveChoices(it), other = it.type === 'main' ? 'side' : 'main';
  const done = it.repeat ? !!it.hits?.[occ || tday()] : it.done;
  const item = (q, text, k = '') => `<button type="button" role="menuitem" data-q="${q}" data-k="${k}">${esc(text)}</button>`;
  const el = document.createElement('div');
  el.className = 'menu'; el.setAttribute('role', 'menu'); el.setAttribute('aria-label', it.title);
  el.innerHTML = (it.repeat && (occ || tday()) > tday() ? '' : item('done', done ? 'Mark not finished' : 'Mark finished')) + moves.map(([t], k) => item('move', t, k)).join('') +
    item('type', `Change to ${TYPES[other].toLowerCase()}`) + item('copy', 'Duplicate') + item('del', 'Delete');
  document.body.append(el);
  menu = { el, at: Date.now() };
  el.style.left = Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + 'px';
  el.style.top = Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8)) + 'px';
  el.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...el.children], i = all.indexOf(document.activeElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-q]'), i = b && find(it.id);
    closeMenu();
    if (!i) return;
    switch (b.dataset.q) {
      case 'done': finish(i, occ); break;
      case 'move': { const [, d, t] = moves[+b.dataset.k]; moveQuest(i, d, t); break; }
      case 'type': i.type = other; pickBonus(state, tday()); commit(`Changed to ${TYPES[other].toLowerCase()}`); break;
      case 'copy': {
        const c = JSON.parse(JSON.stringify(i));
        Object.assign(c, { id: uid(), created: Date.now(), done: false, doneDay: null, doneAt: null, reward: null, penalized: null, title: `${i.title} (copy)` });
        if (c.repeat) c.hits = {};
        state.items.push(c); commit('Duplicated');
        break;
      }
      case 'del': state.items = state.items.filter(x => x !== i); commit(`Deleted ${i.title}`); break;
    }
  });
  el.querySelector('button').focus({ preventScroll: true });
}
function moveQuest(i, date, time) {
  reschedule(i, date, time, tday());
  pickBonus(state, tday());
  commit(date ? `Moved to ${date === tday() ? 'today' : fmtDay(date)}${i.time ? ` at ${fmtTime(i.time)}` : ''}` : 'Date removed');
}
const pressed = t => {
  const el = t.closest('.page [data-id]'), it = el && !t.closest('.edit-host') && find(el.dataset.id);
  return it && it.type !== 'review' ? { it, el } : null;
};
document.addEventListener('contextmenu', e => {
  if (e.target.closest('input,textarea,select,a[href^=http]')) return;
  const p = pressed(e.target);
  if (!p) return;
  e.preventDefault();
  if (Date.now() - (lp.fired || 0) < 700) return; // the long-press already opened it
  openMenu(p.it, p.el.dataset.occ || null, e.clientX, e.clientY);
});
// Long-press on touch: hold still for about half a second.
const lp = { t: 0, x: 0, y: 0, fired: 0, on: false };
const lpCancel = () => { clearTimeout(lp.t); lp.on = false; };
// The tap that ends a long-press or a swipe must not also press what's under it.
function swallowClick(ms) {
  const block = ev => { ev.stopPropagation(); ev.preventDefault(); };
  document.addEventListener('click', block, { capture: true, once: true });
  setTimeout(() => document.removeEventListener('click', block, { capture: true }), ms);
}
document.addEventListener('pointerdown', e => {
  if (menu && !e.target.closest('.menu')) closeMenu();
  const p = e.pointerType !== 'mouse' && pressed(e.target);
  if (!p) return;
  Object.assign(lp, { x: e.clientX, y: e.clientY, on: true });
  clearTimeout(lp.t);
  lp.t = setTimeout(() => {
    lp.fired = Date.now(); lp.on = false; if (state.settings.haptics) buzz(12);
    addEventListener('pointerup', () => swallowClick(300), { once: true });
    openMenu(p.it, p.el.dataset.occ || null, lp.x, lp.y);
  }, 480);
});
document.addEventListener('pointermove', e => { if (lp.on && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) lpCancel(); });
document.addEventListener('pointerup', lpCancel);
document.addEventListener('pointercancel', lpCancel);
addEventListener('scroll', () => { lpCancel(); if (menu && Date.now() - menu.at > 250) closeMenu(); }, { passive: true });

// ---------- add box ----------
// What you type is sorted live into type, area, day and time. A change you make
// to one of those sticks to that quest while you keep typing.
let qaFix = [];
function qaItems() {
  const v = $('qa').value.trim();
  if (!v) return [];
  const items = sortInput(v, now());
  if (qaFix.length !== items.length) qaFix = items.map((_, i) => qaFix[i] || {});
  return items.map((p, i) => {
    const o = { ...p, ...qaFix[i] };
    if (o.type === 'review') o.type = 'side';
    if (o.repeat && !o.date) o.date = tday();
    return o;
  });
}
function drawPreview() {
  const box = $('qa-preview'), items = qaItems();
  box.classList.toggle('hide', !items.length);
  if (!items.length) { qaFix = []; box.innerHTML = ''; return; }
  box.innerHTML = items.map((p, i) => `<div class="pv" data-i="${i}"><b>${esc(p.title)}</b>
      <select data-k="type" aria-label="Type">${typeOptions(p.type)}</select>
      <select data-k="region" aria-label="Area">${areaOptions(p.region)}</select>
      <input type="date" data-k="date" aria-label="Day" value="${esc(p.date || '')}">
      <input type="time" data-k="time" aria-label="Time" value="${esc(p.time || '')}">
      <select data-k="alert" aria-label="Alert" title="Alerts arrive while Outpost is open">${alertOptions(p.alert)}</select>
      ${p.repeat ? `<span>${esc(repeatText(p.repeat, p.date))}</span>` : ''}${p.place ? `<span>At ${esc(p.place)}</span>` : ''}
      ${items.length === 1 ? '<button type="button" class="btn" data-act="qa-more">More options</button>' : ''}</div>`).join('');
}
$('qa').addEventListener('input', drawPreview);
// a pasted list keeps one quest per line
$('qa').addEventListener('paste', e => {
  const text = e.clipboardData?.getData('text') || '';
  if (!/\n/.test(text.trim())) return;
  e.preventDefault();
  const el = $('qa');
  el.setRangeText(text.trim().split(/\s*\n\s*/).join(', '), el.selectionStart, el.selectionEnd, 'end');
  drawPreview();
});
$('qa-preview').addEventListener('change', e => {
  const k = e.target.dataset.k; if (!k) return;
  const fix = qaFix[+e.target.closest('.pv').dataset.i];
  const v = e.target.value;
  fix[k] = k === 'alert' ? (v === '' ? null : v === 'none' ? v : +v) : v || null;
  if (k === 'alert') alertPicked(v, qaItems()[+e.target.closest('.pv').dataset.i]?.time).then(err => { if (err) toast(err); drawPreview(); });
  if (k === 'date' && !fix.date) fix.repeat = null;
});
function clearAdd() { $('qa').value = ''; qaFix = []; drawPreview(); }
const newItem = d => {
  const it = { id: uid(), title: d.title, type: d.type, region: d.region, date: d.date, time: d.time, notes: d.notes || '', done: false, created: Date.now() };
  for (const k of ['place', 'geo', 'alert', 'links', 'files']) if (d[k] != null) it[k] = d[k];
  if (d.repeat) { it.repeat = d.repeat; it.hits = {}; }
  return it;
};
function addQuests(added) {
  state.items.push(...added);
  pickBonus(state, tday());
  blip();
  const one = added.length === 1 && added[0];
  commit(one ? `${one.title} added${whereAdded(one)}` : `${added.length} quests added`, { go: { label: 'Show', fn: () => showItem(added[0]) } });
}
$('qa-form').addEventListener('submit', e => {
  e.preventDefault();
  const items = qaItems();
  if (!items.length) { $('qa').focus(); return; }
  clearAdd();
  addQuests(items.map(newItem));
});
// The day a new quest shows up on.
const firstDay = it => it.repeat && occursOn(it.repeat, it.date, tday()) ? tday() : it.date;
function whereAdded(it) {
  const d = firstDay(it);
  return !d ? ' with no date' : ` ${d === tday() ? 'today' : 'on ' + fmtDay(d)}${it.time ? ` at ${fmtTime(it.time)}` : ''}`;
}
function showItem(it) {
  const d = firstDay(it), day = tday();
  if (!d) ui.more.add('undated');
  const hash = !d || d <= day ? '#today' : calHash('day', d);
  if (location.hash === hash) render(); else location.hash = hash;
  setTimeout(() => {
    const el = document.querySelector(`.page.on [data-id="${CSS.escape(it.id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('found'); setTimeout(() => el.classList.remove('found'), 1600);
  }, 120);
}

// ---------- dialogs ----------
const sheet = $('sheet');
let sheetDone = null;
function openSheet(html, onSubmit) {
  if (sheet.open) sheet.close();
  sheet.innerHTML = `<form method="dialog">${html}</form>`;
  sheetDone = onSubmit;
  sheet.showModal();
  sheet.querySelector('input,textarea')?.focus();
}
sheet.addEventListener('submit', e => {
  if (ed?.dialog) return;      // the quest editor handles its own
  e.preventDefault();
  const v = e.submitter?.value, done = sheetDone;
  sheet.close();
  if (v !== 'cancel') done?.(v, Object.fromEntries(new FormData(e.target)));
});
// a click outside closes it, unless that would lose something typed
sheet.addEventListener('pointerdown', e => { if (e.target === sheet && !(ed && JSON.stringify(readEditor()) !== ed.before)) sheet.close(); });
sheet.addEventListener('close', () => { if (sheet.open) return; sheetDone = null; if (ed?.dialog) dropEditor(); sheet.replaceChildren(); });

function habitSheet(h) {
  const id = h?.id, day = tday(), set = new Set(h?.days);
  openSheet(`<h2>${h ? 'Edit habit' : 'Add habit'}</h2>
    <div class="fields">
    <label class="f wide"><span>Habit</span><input type="text" name="name" required placeholder="Morning run" value="${esc(h?.name || '')}"></label>
    <label class="f wide"><span title="You earn it after ${RULES.perkDays} days, in a row or not">Perk name</span><input type="text" name="perk" required placeholder="Iron Will" value="${esc(h?.perk || '')}"></label></div>
    ${h ? historyGrid(grid(() => false, d => set.has(d), day, 16), `${h.name}, last 16 weeks`) : ''}
    <div class="btns"><button class="btn pri" value="save">${h ? 'Save habit' : 'Add habit'}</button><button class="btn" value="cancel" formnovalidate>Cancel</button>${h ? '<button class="btn danger" value="delete" formnovalidate>Delete habit</button>' : ''}</div>`,
  (v, d) => {
    h = id && state.habits.find(x => x.id === id);   // a sync may have replaced it while the dialog was open
    if (v === 'delete') { state.habits = state.habits.filter(x => x.id !== id); commit('Habit deleted'); return; }
    if (h) Object.assign(h, { name: d.name.trim(), perk: d.perk.trim() });
    else state.habits.push({ id: uid(), name: d.name.trim(), perk: d.perk.trim(), days: [], earned: null });
    commit(h ? 'Habit saved' : 'Habit added');
  });
}
function confirmSheet(title, text, okLabel, onOk) {
  openSheet(`<h2>${esc(title)}</h2><p>${esc(text)}</p>
    <div class="btns"><button class="btn pri" value="ok">${esc(okLabel)}</button><button class="btn" value="cancel">Cancel</button></div>`, onOk);
}
function historyGrid(cells, label) {
  const word = { done: 'done', miss: 'missed', off: 'not scheduled', today: 'due today', future: '' };
  return `<div class="f"><span>Last 16 weeks</span><div class="hgrid" role="img" aria-label="${esc(label)}">${cells.map(c => `<i class="${c.s}" title="${esc(fmtDay(c.d))}${word[c.s] ? ', ' + word[c.s] : ''}"></i>`).join('')}</div></div>`;
}
// Copy text; if the clipboard is refused, show it to copy by hand.
async function copyText(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg || 'Copied'); return; } catch {}
  openSheet(`<h2>Copy this text</h2><textarea id="copy-box" rows="10" readonly aria-label="Text to copy">${esc(text)}</textarea>
    <div class="btns"><button class="btn" value="cancel">Close</button></div>`);
  const b = $('copy-box'); b.focus(); b.select();
}

// ---------- quest editor ----------
// One form for new and saved quests. On Today it opens in the quest's own row;
// everywhere else it opens in a dialog. Only one is open at a time.
let ed = null;                 // { id, occ, node, dialog, isNew, files, geo, before }
const fileUsed = id => state.items.some(i => i.files?.some(f => f.id === id));

function openEditor(it, { occ = null, isNew = false, dialog = isNew || ui.tab !== 'today', history = false, onSave = null } = {}) {
  if (ed) { if (ed.dialog) { dropEditor(); sheet.close(); } else saveEditor(); it = find(it.id) || it; }
  const node = document.createElement('form');
  node.className = 'editor';
  node.innerHTML = editorHtml(it, { isNew, dialog, history, occ });
  ed = { id: it.id, occ, node, dialog, isNew, files: (it.files || []).slice(), geo: it.geo || null, onSave };
  if (dialog) { sheet.replaceChildren(node); sheet.showModal(); } else renderToday();
  wireEditor(it);
  ed.before = JSON.stringify(readEditor());
  const title = $('e-title');
  title.focus({ preventScroll: dialog }); title.setSelectionRange(title.value.length, title.value.length);
}
const newQuest = (seed = {}, onSave) => openEditor({ title: '', type: 'main', region: state.settings.regions[0].id, date: tday(), time: '', ...seed }, { isNew: true, onSave });

// The alert menu for one quest. '' follows the setting, which may be off.
function alertOptions(cur) {
  const n = state.settings.notify || {};
  const usual = notify.LEADS.find(l => l[0] === +(n.lead ?? 10))?.[1].toLowerCase();
  const first = n.on ? [['', `Usual, ${usual}`], ['none', 'No alert']] : [[cur === 'none' ? 'none' : '', 'No alert']];
  return options([...first, ...notify.LEADS], cur);
}
// Picking a time for one quest turns alerts on, so the choice isn't silently ignored.
// Returns what stands in the way of the alert, if anything.
async function alertPicked(value, time) {
  if (value === '' || value === 'none') return '';
  if (await notify.ask() !== 'granted') {
    return notify.isiPhone() && !notify.standalone() ? 'To get alerts, add Outpost to your Home Screen' : notify.supported() ? 'Alerts are blocked in your browser settings' : 'This browser can’t show alerts';
  }
  if (!state.settings.notify.on) { state.settings.notify.on = true; keep(); }
  return time ? '' : 'Add a time to get the alert';
}

function editorHtml(it, { isNew, dialog, history, occ }) {
  const extra = it.place || it.notes || it.links?.length || it.files?.length;
  const finished = it.repeat ? !!it.hits?.[occ] : it.done;
  const f = (label, control, cls = '') => `<label class="f ${cls}"><span>${label}</span>${control}</label>`;
  return `<h2 class="${dialog ? '' : 'vh'}">${isNew ? 'Add quest' : 'Edit quest'}</h2>
    <div class="fields">
      ${f('Title', `<input type="text" id="e-title" required autocomplete="off" value="${esc(it.title)}">`, 'wide')}
      ${f('Type', `<select id="e-type">${typeOptions(it.type)}</select>`)}
      ${f('Area', `<select id="e-region">${areaOptions(it.region)}</select>`)}
      ${f(`<span id="e-date-l">${it.repeat ? 'Starts' : 'Day'}</span>`, `<input type="date" id="e-date" value="${esc(it.date || '')}">`)}
      ${f('Time', `<input type="time" id="e-time" value="${esc(it.time || '')}">`)}
      ${f('Repeat', `<select id="e-rep">${options(REPEATS, presetOf(it.repeat))}</select>`)}
      ${f('<span title="Alerts arrive while Outpost is open">Alert</span>', `<select id="e-alert">${alertOptions(it.alert)}</select>`)}
    </div>
    <p class="err hide" id="e-alert-err"></p>
    ${repeatBox(it)}
    <details ${extra ? 'open' : ''}><summary>More options</summary>
      <div class="fields">
        ${f('Place', `<input type="text" id="e-place" autocomplete="off" placeholder="Name or Apple Maps link" value="${esc(it.place || '')}">`)}
        ${f('Notes', `<textarea id="e-notes" rows="3">${esc(it.notes || '')}</textarea>`, 'wide')}
        ${f('Links, one per line', `<textarea id="e-links" rows="2" placeholder="https://">${esc(linksText(it.links))}</textarea>`, 'wide')}
      </div>
      <div class="btns">${LINK_PRESETS.map(([name]) => `<button type="button" class="btn" data-preset="${name}">Add ${name} link</button>`).join('')}<label class="btn file">Attach file<input type="file" id="e-file" multiple></label></div>
      <div id="e-files" class="files"></div>
    </details>
    ${history && it.repeat ? historyGrid(grid(d => occursOn(it.repeat, it.date, d), d => !!it.hits?.[d], tday(), 16), `${it.title}, last 16 weeks`) : ''}
    <div class="btns"><button class="btn pri">${isNew ? 'Add quest' : 'Save quest'}</button><button type="button" class="btn" data-ed="cancel">Cancel</button>${!isNew && dialog && !history && it.type !== 'review' && !(occ > tday()) ? `<button type="button" class="btn" data-ed="done">Mark ${finished ? 'not ' : ''}finished</button>` : ''}${isNew ? '' : '<button type="button" class="btn danger" data-ed="delete">Delete quest</button>'}</div>`;
}
function readEditor() {
  // If the title still holds the date words we filled in, drop them from it.
  const val = id => $(id).value.trim();
  const date = val('e-date') || null, time = val('e-time') || null, repeat = readRepeat(date || tday());
  let title = val('e-title');
  const p = parseChunk(title, now());
  if (title !== ed.title && (p.date || p.time) && (p.date || null) === date && (!p.time || p.time === time)) title = p.title;
  const links = parseLinks($('e-links').value), alert = $('e-alert').value;
  return { title, type: $('e-type').value, region: $('e-region').value || null, date: repeat && !date ? tday() : date, time, notes: val('e-notes'), repeat,
    place: val('e-place') || null, geo: val('e-place') ? ed.geo : null, links: links.length ? links : null, files: ed.files.length ? ed.files : null,
    alert: alert === '' ? null : alert === 'none' ? 'none' : +alert };
}
function wireEditor(it) {
  const { node } = ed;
  ed.title = it.title;
  node.addEventListener('submit', e => { e.preventDefault(); e.stopPropagation(); saveEditor(); });
  node.addEventListener('keydown', e => { if (e.key === 'Escape' && !ed?.dialog) { e.stopPropagation(); cancelEditor(); } });
  node.addEventListener('click', e => {
    const b = e.target.closest('[data-ed],[data-preset],[data-fopen],[data-frm]');
    if (!b) return;
    const id = ed.id, occ = ed.occ;
    if (b.dataset.ed === 'cancel') cancelEditor();
    else if (b.dataset.ed === 'done') { saveEditor({ quiet: true }); const i = find(id); if (i) finish(i, occ); }
    else if (b.dataset.ed === 'delete') { closeEditor(); state.items = state.items.filter(i => i.id !== id); commit('Quest deleted'); }
    else if (b.dataset.preset) {
      const ta = $('e-links'), [name, url] = LINK_PRESETS.find(p => p[0] === b.dataset.preset);
      ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + `${name} | ${url}`; ta.focus();
    } else if (b.dataset.fopen) openFile(ed.files[+b.dataset.fopen]).then(ok => { if (!ok) toast('That file is on another device'); });
    else { ed.files.splice(+b.dataset.frm, 1); drawFiles(); }
  });
  $('e-file').onchange = async e => {
    const mine = ed, list = [...e.target.files]; e.target.value = '';
    for (const f of list) { try { mine.files.push(await storeFile(f)); } catch (x) { toast(x.message || 'Couldn’t attach that file'); } }
    if (ed === mine) drawFiles();
  };
  drawFiles();
  wireRepeat();
  // a toast would sit behind the dialog, so the problem shows in the form
  const checkAlert = async () => {
    const err = await alertPicked($('e-alert').value, $('e-time').value), box = $('e-alert-err');
    if (box) { box.textContent = err; box.classList.toggle('hide', !err); }
  };
  $('e-alert').addEventListener('change', checkAlert);
  $('e-time').addEventListener('change', () => { if (!$('e-alert-err').classList.contains('hide')) checkAlert(); });
  attachPlaceBox($('e-place'), ({ geo }) => { if (geo !== undefined) ed.geo = geo; else if (!$('e-place').value.trim()) ed.geo = null; });
  fillFromTitle(ed.isNew);
}
function drawFiles() {
  $('e-files').innerHTML = ed.files.map((f, i) => `<span><button type="button" class="btn" data-fopen="${i}" title="${sizeText(f.size)}, kept on this device">${esc(f.name)}</button><button type="button" class="btn" data-frm="${i}">Remove</button></span>`).join('');
}
function saveEditor({ quiet = false } = {}) {
  if (!ed) return;
  const patch = readEditor(), { id, isNew, before, onSave } = ed;
  if (!patch.title) { if (!isNew) cancelEditor(); return; }
  closeEditor();
  if (isNew) { onSave?.(); addQuests([newItem(patch)]); return; }
  if (JSON.stringify(patch) === before) { renderIfToday(); return; }
  // A sync may have replaced the quest while it was open: change the current one.
  const it = find(id);
  if (!it) { renderIfToday(); toast('That quest was deleted on another device'); return; }
  // moving a missed quest to a new date gives it a fresh deadline
  if (patch.date !== it.date && (!patch.date || patch.date >= tday())) it.penalized = null;
  if (patch.repeat) { it.hits ||= {}; it.done = false; it.doneDay = null; }
  Object.assign(it, patch);
  for (const k of ['repeat', 'place', 'geo', 'alert', 'links', 'files']) if (it[k] == null) delete it[k];
  pickBonus(state, tday());
  commit(quiet ? null : 'Quest saved');
}
const renderIfToday = () => { if (ui.tab === 'today') renderToday(); };
function dropEditor() {
  if (ed?.isNew) for (const f of ed.files) if (!fileUsed(f.id)) dropFile(f.id);
  ed = null;
}
// Forget the form but keep its files: the caller is saving or deleting.
function closeEditor() { const d = ed?.dialog; ed = null; if (d) sheet.close(); }
function cancelEditor() { const d = ed?.dialog; if (d) sheet.close(); else { dropEditor(); renderIfToday(); } }
// Redraw a list that holds the open editor without losing what's typed or the caret.
function withEditor(draw) {
  if (!ed || ed.dialog) { draw(); return; }
  const a = document.activeElement, mine = ed.node.contains(a), sel = mine && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  draw();
  let host = document.querySelector('.edit-host');
  if (!host) { host = document.createElement('div'); host.className = 'edit-host'; $('list').prepend(host); }
  host.append(ed.node);
  if (mine) { a.focus({ preventScroll: true }); if (sel && sel[0] != null) a.setSelectionRange(...sel); }
}

// ---------- repeat fields ----------
const PRESETS = {
  none: null,
  day: { freq: 'day', every: 1 },
  weekdays: { freq: 'week', every: 1, days: [1, 2, 3, 4, 5] },
  week: { freq: 'week', every: 1 },
  week2: { freq: 'week', every: 2 },
  month: { freq: 'month', every: 1 },
  year: { freq: 'year', every: 1 },
};
const REPEATS = [['none', 'Never'], ['day', 'Every day'], ['weekdays', 'Weekdays'], ['week', 'Every week'], ['week2', 'Every other week'], ['month', 'Every month'], ['year', 'Every year'], ['custom', 'Custom']];
function presetOf(r) {
  if (!r) return 'none';
  if (r.end) return 'custom';
  const k = Object.keys(PRESETS).find(k => {
    const p = PRESETS[k];
    return p && p.freq === r.freq && p.every === r.every && (!p.days || (r.days || []).join() === p.days.join()) && (p.days || r.freq !== 'week' || (r.days || []).length === 1);
  });
  return k || 'custom';
}
function repeatBox(it) {
  const r = it.repeat, start = it.date ? fromKey(it.date) : now(), weekly = (r?.freq || 'week') === 'week';
  const days = r?.days?.length ? r.days : [start.getDay()];
  return `<div class="fields ${presetOf(r) === 'custom' ? '' : 'hide'}" id="rep-box">
      <label class="f"><span>Repeat every</span><span class="pair"><input type="number" id="e-every" min="1" max="99" value="${r?.every || 1}"><select id="e-freq" aria-label="Unit">${options([['day', 'days'], ['week', 'weeks'], ['month', 'months'], ['year', 'years']], r?.freq || 'week')}</select></span></label>
      <div class="f ${weekly ? '' : 'hide'}" id="rep-days" role="group" aria-label="On"><span>On</span><span class="dows">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label title="${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d]}"><input type="checkbox" name="rd" value="${d}" ${days.includes(d) ? 'checked' : ''}><span>${'SMTWTFS'[d]}</span></label>`).join('')}</span></div>
      <label class="f"><span>Until</span><input type="date" id="e-end" value="${esc(r?.end || '')}"></label>
    </div>`;
}
const dayBoxes = () => [...ed.node.querySelectorAll('[name=rd]')];
function readRepeat(startDay) {
  if ($('e-rep').value === 'none') return null;
  return cleanRule({ freq: $('e-freq').value, every: $('e-every').value, days: dayBoxes().filter(x => x.checked).map(x => +x.value), end: $('e-end').value || null }, startDay);
}
function setRepeat(rule, startDay) {
  $('e-rep').value = presetOf(rule);
  $('rep-box').classList.toggle('hide', $('e-rep').value !== 'custom');
  $('e-date-l').textContent = rule ? 'Starts' : 'Day';
  if (!rule) return;
  $('e-every').value = rule.every; $('e-freq').value = rule.freq; $('e-end').value = rule.end || '';
  const days = rule.days?.length ? rule.days : [fromKey(startDay).getDay()];
  for (const x of dayBoxes()) x.checked = days.includes(+x.value);
  $('rep-days').classList.toggle('hide', rule.freq !== 'week');
}
function wireRepeat() {
  const start = () => $('e-date').value || tday();
  $('e-rep').addEventListener('change', () => {
    const v = $('e-rep').value;
    if (v !== 'custom') { setRepeat(PRESETS[v] && cleanRule(PRESETS[v], start()), start()); return; }
    $('rep-box').classList.remove('hide'); $('e-date-l').textContent = 'Starts';
  });
  $('e-freq').addEventListener('change', () => $('rep-days').classList.toggle('hide', $('e-freq').value !== 'week'));
  // "Every week" follows the start day
  $('e-date').addEventListener('change', () => { const v = $('e-rep').value; if (v === 'week' || v === 'week2') setRepeat(cleanRule(PRESETS[v], start()), start()); });
}
// Fill day, time and repeat (and for a new quest its type and area) from the title as it's typed.
function fillFromTitle(isNew) {
  const title = $('e-title'), touched = new Set();
  for (const id of ['e-type', 'e-region', 'e-date', 'e-time', 'e-rep']) $(id).addEventListener('input', () => touched.add(id));
  title.addEventListener('input', () => {
    const p = parseChunk(title.value || '', now());
    const set = (id, v) => { if (!touched.has(id) && v != null) $(id).value = v; };
    if (p.date) set('e-date', p.date);
    if (p.time) set('e-time', p.time);
    if (isNew && p.type !== 'review') { set('e-type', p.type); if (p.region) set('e-region', p.region); }
    if (p.place && !$('e-place').value) $('e-place').value = p.place;
    if (p.repeat && !touched.has('e-rep')) setRepeat(p.repeat, p.date || tday());
  });
}

// ---------- actions ----------
function finish(it, occ) {
  if (occ && occ > tday()) { toast('That day hasn’t come yet'); return; }
  const r = complete(state, it.id, now(), occ);
  blip(!!r);
  commit(r ? rewardText(r) : 'Marked not finished');
}
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const el = btn.closest('[data-id]'), it = el && find(el.dataset.id), occ = el?.dataset.occ || null;
  const habit = state.habits.find(h => h.id === btn.closest('[data-hid]')?.dataset.hid);
  switch (btn.dataset.act) {
    case 'done': case 'rep-day': if (it) finish(it, occ); break;
    case 'edit': if (it) openEditor(it, { occ }); break;
    case 'history': if (it) openEditor(it, { history: true }); break;
    case 'move': if (it) moveQuest(it, btn.dataset.day); break;
    case 'more': { const k = btn.dataset.key; if (!ui.more.delete(k)) ui.more.add(k); render(); break; }
    case 'slot': {
      const y = e.clientY - btn.getBoundingClientRect().top;
      newQuest({ date: btn.dataset.day, time: hm(Math.min(23 * 60 + 30, +btn.dataset.from * 60 + Math.floor(y / HOUR * 2) * 30)) });
      break;
    }
    case 'qa-more': newQuest(qaItems()[0], clearAdd); break;
    case 'entry-del': lists.removeEntry(state, btn.closest('[data-entry]').dataset.entry); commit('Item deleted'); break;
    case 'list-share': { const l = currentList(); navigator.share({ title: l.name, text: lists.openText(state, l.id) }).catch(e => { if (e.name !== 'AbortError') copyText(lists.openText(state, l.id), 'List copied'); }); break; }
    case 'list-copy': copyText(lists.openText(state, currentList().id), 'List copied'); break;
    case 'list-clear': lists.clearChecked(state, currentList().id); commit('Checked items cleared'); break;
    case 'list-rename': listSheet(currentList()); break;
    case 'list-delete': { const l = currentList(); lists.deleteList(state, l.id); commit(`Deleted ${l.name}`); break; }
    case 'habit': {
      if (!habit) return;
      const had = habit.days.includes(btn.dataset.day);
      habitCheck(state, habit.id, now(), btn.dataset.day); blip(!had);
      commit(had ? 'Marked not finished' : rewardText(RULES.reward.habit));
      break;
    }
    case 'habit-edit': if (habit) habitSheet(habit); break;
    case 'new-habit': habitSheet(null); break;
    case 'fortify': if (fortify(state, now())) { blip(); commit(`Threat is now ${state.stats.threat}`); } break;
    case 'accept': state.bonus.accepted = true; blip(); commit('Bonus quest added to today'); break;
    case 'points': pointsSheet(); break;
    case 'copy-week': copyText(planPrompt(), 'Week copied'); break;
    case 'theme': state.settings.theme = btn.dataset.theme; commit(); break;
  }
});

// Swipe a quest right to finish it (touch).
{
  let r = null, x0 = 0, y0 = 0, dx = 0, swiping = false;
  const reset = () => { if (r) { r.style.transform = ''; r.classList.remove('arm'); } r = null; };
  document.addEventListener('pointerdown', e => {
    r = e.pointerType === 'mouse' ? null : e.target.closest('.row[data-id]');
    x0 = e.clientX; y0 = e.clientY; dx = 0; swiping = false;
  });
  document.addEventListener('pointermove', e => {
    if (!r) return;
    dx = e.clientX - x0;
    if (!swiping && Math.abs(e.clientY - y0) > 12) { r = null; return; }
    if (!swiping && dx > 14) swiping = true;
    if (swiping) { r.style.transform = `translateX(${Math.max(0, Math.min(dx, 140))}px)`; r.classList.toggle('arm', dx > 90); }
  });
  document.addEventListener('pointerup', () => {
    const el = r, go = swiping && dx > 90;
    reset();
    if (!el || !swiping) return;
    if (go) el.querySelector('[data-act=done]')?.click();
    swallowClick(300);
  });
  document.addEventListener('pointercancel', reset);
}

// Keys: 1 to 6 switch pages, N or / starts a new quest, Ctrl/Cmd+Z undoes,
// Ctrl+Alt (or Option+Command) with the arrows steps through the pages.
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && menu) { e.preventDefault(); closeMenu(); return; }
  if (sheet.open) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName), mod = e.ctrlKey || e.metaKey;
  if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); undo(); return; }
  if (mod && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    e.preventDefault();
    location.hash = TABS[(TABS.indexOf(ui.tab) + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    return;
  }
  if (mod || e.altKey || typing) return;
  if ('123456'.includes(e.key)) location.hash = TABS[+e.key - 1];
  if (e.key === '/' || e.key.toLowerCase() === 'n') { e.preventDefault(); location.hash = 'today'; setTimeout(() => $('qa').focus(), 50); }
});

// ---------- Settings ----------
const THEMES = [['field', 'Parchment'], ['field-desert', 'Desert'], ['field-coast', 'Coast'], ['field-berry', 'Berry'], ['field-moss', 'Moss'], ['field-night', 'Night'], ['field-bunker', 'Navy and gold'], ['green', 'Terminal green'], ['amber', 'Terminal amber'], ['ice', 'Terminal blue'], ['magenta', 'Terminal pink'], ['paper', 'Black and white']];
const setSwitch = (id, on) => $(id).setAttribute('aria-checked', !!on);
function renderSettings() {
  const s = state.settings;
  $('title').textContent = 'Settings';
  $('themes').innerHTML = THEMES.map(([id, name]) => `<button type="button" class="theme" data-act="theme" data-theme="${id}" aria-pressed="${s.theme === id}"><span class="sw" aria-hidden="true"><i></i><i></i><i></i></span>${name}</button>`).join('');
  setSwitch('s-sound', s.sound); setSwitch('s-haptics', s.haptics);
  $('s-end').innerHTML = options([0, 1, 2, 3, 4, 5, 6].map(h => [h, fmtHour(h)]), s.dayEnd);
  renderAlerts();
  const areas = $('areas');
  if (!areas.contains(document.activeElement)) areas.innerHTML = s.regions.map((r, i) => `<input type="text" data-reg="${esc(r.id)}" value="${esc(areaName(r))}" maxlength="24" aria-label="Area ${i + 1}" autocomplete="off">`).join('');
  renderClaude();
  renderSync();
  renderGcal();
}
function renderAlerts() {
  const n = state.settings.notify, perm = notify.permission(), on = n.on && perm === 'granted';
  $('s-alerts').innerHTML = options([['off', 'Off'], ...notify.LEADS], on ? n.lead ?? 10 : 'off');
  const err = perm === 'unsupported' ? (notify.isiPhone() && !notify.standalone() ? 'To get alerts, tap Share, then Add to Home Screen, and open Outpost from there.' : 'This browser can’t show alerts.')
    : perm === 'denied' ? 'Alerts are blocked. Allow notifications for this site in your browser settings.' : '';
  $('s-alerts').disabled = perm === 'unsupported';
  $('alerts-err').textContent = err; $('alerts-err').classList.toggle('hide', !err);
}
$('s-alerts').onchange = async e => {
  const v = e.target.value, n = state.settings.notify;
  if (v === 'off') { n.on = false; commit('Alerts off'); return; }
  if (await notify.ask() !== 'granted') { renderAlerts(); return; }
  Object.assign(state.settings.notify, { on: true, lead: +v }); commit('Alerts on');
};
$('s-sound').onclick = () => { state.settings.sound = !state.settings.sound; commit(); blip(); };
$('s-haptics').onclick = () => { state.settings.haptics = !state.settings.haptics; commit(); blip(); };
$('s-end').onchange = e => {
  // keep the current game day stable when the rule changes
  state.settings.dayEnd = +e.target.value;
  state.lastDay = state.lastDay > tday() ? tday() : state.lastDay;
  commit('Day end changed');
};
$('areas').addEventListener('change', e => {
  const r = state.settings.regions.find(x => x.id === e.target.dataset.reg), v = e.target.value.trim();
  if (!r) return;
  if (v && v !== areaName(r)) { r.name = v; commit('Area renamed'); }
  e.target.value = areaName(r);
});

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

$('exp').onclick = () => saveFile(`outpost-backup-${dayKey(now())}.json`, JSON.stringify(state, null, 1), 'application/json');
$('imp').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const s = migrate(JSON.parse(await f.text()));
    if (!s) throw 0;
    confirmSheet('Restore backup?', `This replaces everything here with the backup (${plural(s.items.length, 'item')}).`, 'Restore backup', () => {
      // The backup replaces everything, on every synced device.
      const t = Date.now();
      s.resetAt = t; s.deleted = { ...state.deleted };
      for (const r of RECORDS.flatMap(k => s[k])) { r.updated = t; delete s.deleted[r.id]; }
      // Calendar links only for what's in the backup: nothing gets deleted in Google.
      const ids = new Set(s.items.map(i => i.id));
      s.gcal = { ...state.gcal, map: Object.fromEntries(Object.entries(state.gcal?.map || {}).filter(([id]) => ids.has(id))) };
      state = s; rollover(state, now()); commit('Backup restored');
    });
  } catch { toast('That file isn’t an Outpost backup'); }
};
$('reset').onclick = () => confirmSheet('Delete everything?', 'This deletes every quest, habit, list and score on all your synced devices.', 'Delete everything', () => {
  const { settings, deleted } = state; state = Object.assign(newState(), { settings, gcal: { map: {} }, deleted, resetAt: Date.now() }); commit('Everything deleted');
});
// ---------- voice capture ----------
(async () => {
  const mic = $('mic'), box = $('qa');
  let dict = null, rec = null, live = false;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const append = t => { box.value = (box.value.trim() ? box.value.trim() + ', ' : '') + t.trim(); drawPreview(); };
  const setLive = on => { live = on; mic.setAttribute('aria-pressed', on); mic.title = on ? 'Stop listening' : 'Speak'; };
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

// ---------- start ----------
addEventListener('hashchange', route);
smoothTyping(() => { if (state.settings.sound) sfx('type'); });
seen = marks();
function showMissedAlerts() {
  const m = notify.missedSinceLastOpen(state, itemsOn);
  if (m.length) toast(m.length === 1 ? `Missed alert: ${m[0].it.title} at ${fmtTime(m[0].it.time)}` : `Missed ${m.length} alerts: ${m.slice(0, 3).map(a => a.it.title).join(', ')}`);
}
// Email summary card (js/inbox.js). Its key arrives once through an #inbox=KEY link.
const inbox = mountInbox($('inbox'), { getKey: () => state.settings.inboxKey, getFirebase: firebaseHandle, toast });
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
// One account in Settings: logo, name (what it does is in the tooltip), buttons, and a problem if there is one.
const account = (logo, name, about, buttons, problem = '', more = '') => `<div class="set acct"><span title="${esc(about)}">${logo}${esc(name)}</span><div class="btns">${buttons}</div>${problem ? `<p class="err">${esc(problem)}</p>` : ''}</div>${more}`;
function renderClaude() {
  const box = $('claude-box');
  if (!box) return;
  const k = state.settings.claudeKey;
  box.innerHTML = window.claude?.use ? '' : account(LOGOS.claude, 'Claude', 'Claude can read your quests, habits and scores, and add, change or finish quests. It can’t delete anything', k
    ? '<button class="btn" type="button" id="cl-copy">Copy key</button><button class="btn" type="button" id="cl-new">Replace key</button><button class="btn" type="button" id="cl-off">Turn off</button>'
    : '<button class="btn" type="button" id="cl-on">Turn on Claude access</button>');
  if ($('cl-on')) $('cl-on').onclick = () => { state.settings.claudeKey = newKey(); commit('Claude access on. Copy the key and paste it to Claude', { undoable: false }); bridge.refresh(); copyText(claudeLine(state.settings.claudeKey), 'Key copied. Paste it to Claude once'); };
  if ($('cl-copy')) $('cl-copy').onclick = () => copyText(claudeLine(k), 'Key copied. Paste it to Claude once');
  if ($('cl-new')) $('cl-new').onclick = () => confirmSheet('Replace the key?', 'The old key stops working right away. Paste the new one to Claude afterwards.', 'Replace key', async () => {
    await bridge.remove(k); state.settings.claudeKey = newKey(); commit('New key made', { undoable: false }); bridge.refresh(); copyText(claudeLine(state.settings.claudeKey), 'New key copied. Paste it to Claude');
  });
  if ($('cl-off')) $('cl-off').onclick = () => confirmSheet('Turn off Claude access?', 'Claude can’t see or change your quests until you turn it on again with a new key.', 'Turn off Claude access', async () => {
    await bridge.remove(k); delete state.settings.claudeKey; commit('Claude access off', { undoable: false }); bridge.refresh();
  });
}
route();
committed = JSON.stringify(state);
showMissedAlerts();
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
    const big = milestone();
    if (ev.length) toast(ev.length === 1 ? ev[0] : `${ev[0]} and ${ev.length - 1} more`);
    if (big && ev.length) setTimeout(() => toast(big), 3200);
  } finally { closing = false; }
}
let pointerOn = false;
for (const [t, on] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false]]) addEventListener(t, () => { pointerOn = on; }, true);
setInterval(() => {
  closeDays(refreshRemote);
  // keep the next quest and the now line moving, but not under an open form or a finger
  if (document.hidden || pointerOn || menu || ed || sheet.open) return;
  if (ui.tab === 'today') renderToday(); else if (ui.tab === 'calendar') renderCalendar();
}, 60000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  render();
  if (remoteName()) closeDays(refreshRemote); else retrySync();
  showMissedAlerts();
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
atMost(firstConnect, 6000).then(() => closeDays(async () => {})).then(() => sweepFiles(new Set(state.items.flatMap(i => i.files || []).concat(ed?.files || []).map(f => f.id))));
firstConnect.then(ok => {
  const n = signInResult();
  if (!n) return;
  if (n.error) signInHelp(n.error);
  else { syncInfo = null; render(); toast(ok ? 'Signed in. Sync is on' : 'Signed in'); }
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
  openSheet(`<h2>Sign-in problem</h2><p>${esc(SIGNIN_HELP[code] || 'Sign-in didn’t finish. Try again.')}</p>
    <p>Error: <code>${esc(code || e?.message || 'unknown')}</code></p>
    <div class="btns"><button class="btn" value="cancel">Close</button></div>`);
}
async function renderSync() {
  const box = $('sync-box');
  if (!box) return;
  if (window.claude?.use) return;
  const cfg = await firebaseConfig();
  if (!cfg) {
    box.innerHTML = `<label class="f wide"><span>Firebase config</span><textarea id="fb-cfg" rows="4"></textarea></label><div class="btns"><button class="btn" type="button" id="fb-save">Save config</button></div>`;
    $('fb-save').onclick = () => {
      try { setFirebaseConfig($('fb-cfg').value); toast('Config saved. Reloading'); setTimeout(() => location.reload(), 600); }
      catch { toast('That doesn’t look like a Firebase config'); }
    };
    return;
  }
  syncInfo ||= await syncUser().catch(() => ({ available: false }));
  const u = syncInfo.user;
  const about = 'Keeps your quests the same on every device you sign in on';
  box.innerHTML = u
    ? account(LOGOS.google, u.email || u.name || 'Signed in', about, '<button class="btn" type="button" id="fb-out">Sign out</button>', remoteName() === 'firebase' ? '' : syncError() ? 'Can’t reach your synced quests. Trying again.' : '')
    : account(LOGOS.google, 'Google', about, '<button class="btn" type="button" id="fb-google">Sign in with Google</button>');
  if ($('fb-google')) $('fb-google').onclick = async () => {
    try { await signIn('google'); syncInfo = null; const ok = await connectSync(); render(); if (ok) toast('Signed in. Sync is on'); else signInHelp(syncError()); }
    catch (e) { console.warn(e); signInHelp(e); }
  };
  if ($('fb-out')) $('fb-out').onclick = async () => { await signOutSync(); syncInfo = null; toast('Signed out. Saving on this device only'); render(); };
}

// ---------- Google Calendar sync ----------
// Runs while the app is open and Google's hour-long token is still good;
// after that, one tap on "Connect" gets a new one.
function gcalSoon(ms = 4000) {
  if (!state.gcal?.on || gBusy || !savedToken()) return;
  clearTimeout(gTimer); gTimer = setTimeout(() => gcalRun(false), ms);
}
async function gcalRun(manual, token = savedToken()) {
  await atMost(firstSync, 8000);
  if (gBusy || !state.gcal?.on) return;
  if (!token) { if (manual) toast('Sign in to Google again first'); renderGcal(); return; }
  gBusy = true; gProblem = ''; renderGcal();
  try {
    const n = await gcalSync(token, () => state, {
      today: tday(),
      mkItem: f => ({ id: uid(), title: f.title, type: 'event', region: sortInput(f.title, now())[0]?.region || 'self', date: f.date, time: f.time, dur: f.dur, ...(f.days ? { days: f.days } : {}), notes: f.notes, place: f.place, done: false, created: Date.now() }),
    });
    if (n.refused) gProblem = `Google kept its own version of ${plural(n.refused, 'event')} that someone else owns.`;
    gBusy = false;
    if (n.sent || n.got || n.removed) commit(manual ? 'Google Calendar synced' : null, { undoable: false });
    else { keep(); if (manual) toast('Google Calendar is up to date'); }
  } catch (e) {
    console.warn(e);
    if (e instanceof AuthError) { forgetToken(); gProblem = 'Google sign-in has expired.'; }
    else gProblem = e.code === 'gcal/forbidden' ? 'Google refused access to the calendar. Check that the Calendar API is turned on.' : `Sync failed: ${e.message}`;
    if (manual) toast(gProblem);
  }
  gBusy = false; renderGcal();
}
function renderGcal() {
  const box = $('gcal-box');
  if (!box) return;
  const g = state.gcal || {};
  if (window.claude?.use) return;
  const live = !!savedToken();
  const about = 'Copies dated quests and events to your main Google calendar and brings its events here, while Outpost is open. Deleting on one side deletes on both';
  const last = g.last ? `Last synced ${new Date(g.last).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '';
  const sw = (id, label, on, tipText = '') => `<div class="set"><span id="${id}-l" title="${esc(tipText)}">${label}</span><button class="switch" type="button" role="switch" id="${id}" aria-checked="${on}" aria-labelledby="${id}-l"></button></div>`;
  box.innerHTML = g.on
    ? account(LOGOS.googlecalendar, 'Google Calendar', about, (live ? `<button class="btn" type="button" id="g-now" title="${esc(last)}" ${gBusy ? 'disabled' : ''}>Sync now</button>` : '<button class="btn" type="button" id="g-conn">Sign in again</button>') + '<button class="btn" type="button" id="g-off">Turn off</button>', gProblem,
      sw('g-q', 'Send quests to Google Calendar', g.quests !== false, 'When off, only events and reminders are sent') + sw('g-u', 'Send quests with no date', g.undated !== false, 'They show as all-day items on today and move forward each day'))
    : account(LOGOS.googlecalendar, 'Google Calendar', about, '<button class="btn" type="button" id="g-conn">Connect Google Calendar</button>', gProblem);
  const conn = $('g-conn');
  if (conn) conn.onclick = async () => {
    try {
      const t = await connectGoogleCalendar();
      state.gcal ||= { map: {} }; state.gcal.on = true; keep();
      gProblem = ''; await gcalRun(true, t);
    } catch (e) { console.warn(e); gProblem = SIGNIN_HELP[e.code] || (e.code === 'gcal/no-token' ? 'Google gave no calendar access. Try again and tick the calendar box.' : `Couldn’t connect: ${e.message}`); renderGcal(); }
  };
  if ($('g-now')) $('g-now').onclick = () => gcalRun(true);
  if ($('g-off')) $('g-off').onclick = () => { state.gcal.on = false; forgetToken(); gProblem = ''; keep(); renderGcal(); toast('Google Calendar sync is off. Nothing was deleted'); };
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
