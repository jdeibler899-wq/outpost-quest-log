// The shared core the iPhone and Mac apps run (native/core/core.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as core from '../native/core/core.js';
import { buildCore, buildThemes } from '../native/core/build.mjs';
import { MiniURL } from '../native/core/url.js';
import { newState, today } from '../js/game.js';
import { addDays } from '../js/dates.js';

const T = today(newState()), HOUR = 36e5;
const state = () => JSON.parse(core.dump());
const add = (o = {}) => core.addDraft({ ...core.blankDraft(T, null), title: 'Quest', ...o });
const item = title => state().items.find(i => i.title === title);
const fresh = () => core.load(null);

test('the built files match the source', async t => {
  const at = f => readFileSync(new URL(`../native/Outpost/Resources/${f}`, import.meta.url), 'utf8');
  assert.equal(at('themes.json'), buildThemes(), 'run npm run build:native');
  assert.equal(JSON.parse(at('themes.json')).length, 12);
  let built;
  try { built = await buildCore(); } catch (e) { if (e.code === 'ERR_MODULE_NOT_FOUND') return t.skip('esbuild is not installed'); throw e; }
  assert.equal(at('core.js'), built, 'run npm run build:native');
});

test('the URL stand-in agrees with the real one', () => {
  for (const u of ['https://claude.ai/new', 'https://www.Notion.so', 'https://maps.apple.com/?q=Olive%20Garden&ll=40.1,-75.2', 'https://a.co/x?y=1+2#z', 'http://localhost:8080/a']) {
    const a = new MiniURL(u), b = new URL(u);
    assert.deepEqual([a.href, a.protocol, a.hostname, a.searchParams.get('q'), a.searchParams.get('y')], [b.href, b.protocol, b.hostname, b.searchParams.get('q'), b.searchParams.get('y')]);
  }
  for (const u of ['', 'nope', 'https://', 'https://a b.com']) assert.throws(() => new MiniURL(u));
});

test('typing, finishing and undoing score like the website', () => {
  fresh();
  const r = core.addText('send report by today 11:58pm!');
  assert.match(r.message, /added today at 11:58 PM/);
  const it = state().items[0];
  assert.equal(it.type, 'main');
  assert.match(core.finish(it.id).message, /40 XP, 25 scrip, 2 happiness earned/);
  assert.equal(state().stats.xp, 40);
  assert.equal(core.undo().message, 'Undone');
  assert.equal(state().stats.xp, 0);
  assert.equal(state().items[0].done, false);
});

test('a button on an old alert never un-finishes a quest', () => {
  fresh(); add({ title: 'Once' });
  const { id } = item('Once');
  core.finishFromAlert(id, T); core.finishFromAlert(id, T);
  assert.equal(item('Once').done, true);
  add({ title: 'Daily', repeat: { freq: 'day', every: 1, days: [], end: null } });
  const d = item('Daily').id;
  core.finishFromAlert(d, T); core.finishFromAlert(d, T);
  assert.ok(item('Daily').hits[T]);
  assert.equal(core.openQuest(d, T), false);
  assert.equal(core.openQuest(d, addDays(T, 1)), true);
  assert.equal(core.finishFromAlert('gone', T).message, null);
});

test('alerts follow the default lead, the quest’s own, and what is finished', () => {
  fresh();
  const day = addDays(T, 1), from = Date.now(), to = from + 72 * HOUR;
  for (const [title, alert] of [['usual', ''], ['hour', '60'], ['none', 'none'], ['done', '']]) add({ title, date: day, time: '12:00', alert });
  add({ title: 'untimed', date: day });
  assert.equal(core.alerts(from, to, 60).length, 0, 'off by default');
  core.setAlerts(true, 10);
  core.finish(item('done').id);
  const a = core.alerts(from, to, 60);
  assert.deepEqual(a.map(x => x.title), ['hour', 'usual']);
  assert.equal(a[1].fire - a[0].fire, 50 * 60000);
  assert.equal(a[0].body, 'At 12:00 PM, in 1 hour');
  assert.equal(core.alerts(from, to, 1).length, 1);
});

test('the form saves only what changed, on top of a synced edit', () => {
  fresh(); add({ title: 'Plan', notes: 'old' });
  const { id } = item('Plan'), was = core.draft(id);
  const other = state(), o = other.items[0];
  o.notes = 'from the website'; o.updated = Date.now() + 5000; other.savedAt = Date.now() + 5000;
  core.mergeRemote(JSON.stringify(other));
  core.saveDraft(id, { ...was, title: 'Plan trip' }, was);
  assert.equal(item('Plan trip').notes, 'from the website');
  core.remove(id);
  assert.match(core.saveDraft(id, { ...was, title: 'x' }, was).message, /deleted on another device/);
});

test('opening the form and saving with no change saves nothing', () => {
  fresh(); add({ title: 'Same', links: 'https://claude.ai/new', place: 'Library', repeat: { freq: 'week', every: 1, days: [1], end: null } });
  const { id } = item('Same'), before = core.dump(), d = core.draft(id);
  core.saveDraft(id, d, d);
  assert.equal(core.dump(), before);
});

test('merging a copy back in settles, with no new save time', () => {
  fresh(); core.addText('read, call mom tomorrow 5pm, gym every mon wed 6am');
  const json = core.dump();
  assert.equal(core.mergeRemote(json).changed, false);
  assert.equal(core.dump(), json);
  assert.equal(core.matches(json), true);
});

test('a new device never replaces the account it signs in to', () => {
  fresh(); add({ title: 'Synced' }); core.finish(item('Synced').id); core.setTheme('ice');
  const cloud = state(); cloud.stats.xp = 5000; cloud.settings.inboxKey = 'k'.repeat(40);
  fresh(); add({ title: 'Local' }); core.setTheme('amber'); core.reset(); add({ title: 'Local 2' }); core.finish(item('Local 2').id);
  core.mergeRemote(JSON.stringify(cloud), true);
  const s = state();
  assert.equal(s.settings.theme, 'ice');
  assert.equal(s.settings.inboxKey, 'k'.repeat(40));
  assert.deepEqual(s.items.map(i => i.title).sort(), ['Local 2', 'Synced']);
  assert.equal(s.stats.xp, 5040);
});

test('a backup restored before signing in lets newer synced edits win', () => {
  fresh(); add({ title: 'Old name' });
  const backup = core.dump(), cloud = JSON.parse(backup);
  Object.assign(cloud.items[0], { title: 'New name', updated: Date.now() + 1000 }); cloud.savedAt = Date.now() + 1000;
  fresh(); core.restore(backup, false);
  assert.equal(state().items.length, 1);
  core.mergeRemote(JSON.stringify(cloud), true);
  assert.deepEqual(state().items.map(i => i.title), ['New name']);
  core.restore(backup, true);
  assert.ok(state().resetAt);
});

test('fields this version does not know survive a round trip', () => {
  fresh(); add({ title: 'Keep' });
  const s = state(); s.items[0].files = [{ id: 'f', name: 'a.pdf' }]; s.items[0].later = 1; s.future = { a: 1 };
  core.load(JSON.stringify(s));
  const { id } = item('Keep'), d = core.draft(id);
  core.saveDraft(id, { ...d, notes: 'n' }, d);
  assert.equal(state().future.a, 1);
  assert.equal(item('Keep').later, 1);
  assert.equal(item('Keep').files.length, 1);
});

test('missed main quests are charged once', () => {
  fresh(); add({ title: 'Late', date: addDays(T, -1) });
  const s = state(); s.lastDay = addDays(T, -1); core.load(JSON.stringify(s));
  assert.equal(core.dayOver(), true);
  assert.match(core.closeDays().message, /Missed "Late"/);
  assert.equal(core.closeDays().message, null);
  assert.equal(state().stats.happiness, 65);
  assert.equal(core.todayView().late[0].moveLabel, 'Move to today');
});

test('every page draws', () => {
  fresh(); core.addText('dentist tomorrow 3pm, read, gym daily 6am'); core.saveHabit(null, 'Run', 'Iron Will');
  for (const v of ['day', '3day', 'week', 'month']) assert.ok(core.calendarView(v, T).days.length);
  const p = core.progressView();
  assert.equal(p.habits[0].note, '0 of 21 days to Iron Will');
  core.tickHabit(p.habits[0].id, T);
  assert.equal(core.todayView().habits[0].done, true);
  assert.equal(core.historyOf('habit', p.habits[0].id).length, 112);
  assert.ok(core.menuFor(state().items[0].id).moves.length);
  assert.ok(core.settingsView().areas.length === 5);
});

test('signing in for the first time keeps both copies, even after a reset elsewhere', () => {
  fresh(); add({ title: 'Website' });
  const theirs = state();
  fresh(); add({ title: 'Phone' });
  core.mergeRemote(JSON.stringify({ ...theirs, resetAt: Date.now() + 1000 }), true);
  assert.deepEqual(state().items.map(i => i.title).sort(), ['Phone', 'Website']);
});

test('a website backup copied into synced apps keeps progress and never doubles', () => {
  fresh(); add({ title: 'Website' }); core.addList('Groceries');
  const site = state(); site.stats.xp = 900;
  const file = JSON.stringify(site);
  fresh(); add({ title: 'Old' }); core.reset();
  const empty = core.dump();
  core.restore(file, true); core.mergeRemote(empty);
  const first = core.dump();
  core.restore(file, true); core.mergeRemote(first);          // the same file again
  const again = core.dump();
  core.load(empty); core.mergeRemote(again); core.restore(file, true); core.mergeRemote(again);   // and on a second device
  assert.deepEqual([state().items.map(i => i.title), state().lists.length, state().stats.xp], [['Website'], 1, 900]);
});

test('adding a website backup keeps what the app has, and never doubles', () => {
  fresh(); add({ title: 'Website' }); add({ title: 'Site done' }); core.finish(item('Site done').id);
  const site = state(); site.stats.xp = 900;
  const file = JSON.stringify(site);
  fresh(); add({ title: 'Typed on phone' }); add({ title: 'Done on phone' }); core.finish(item('Done on phone').id);
  const earned = state().stats.xp, cloud = core.dump();
  const titles = () => state().items.map(i => i.title).sort();
  const want = ['Done on phone', 'Site done', 'Typed on phone', 'Website'];
  core.addBackup(file); core.mergeRemote(cloud);
  assert.deepEqual(titles(), want);
  assert.equal(state().stats.xp, 900 + earned);
  const first = core.dump();
  core.addBackup(file); core.mergeRemote(first);                                   // the same file again
  core.load(cloud); core.mergeRemote(first); core.addBackup(file); core.mergeRemote(first);   // and on a second device
  assert.deepEqual(titles(), want);
  assert.equal(state().stats.xp, 900 + earned);
  assert.equal(state().log.length, new Set(state().log.map(l => l.id)).size);
});

test('Claude can read and change quests and lists, and one Undo takes a request back', () => {
  fresh();
  const made = core.claudeApply([{ op: 'add', title: 'Grade', type: 'main', date: T, time: '15:00' }, { op: 'addList', name: 'Groceries' }, { op: 'addItems', list: 'groceries', items: ['milk', 'eggs'] }, { op: 'add', title: 'Bad', date: '2026-02-30' }]);
  assert.deepEqual(made.results.map(r => r.ok), [true, true, true, false]);
  const id = made.results[0].id;
  core.claudeApply([{ op: 'update', id, title: 'Grade essays', time: null }, { op: 'done', id }]);
  const seen = core.claudeSnapshot();
  assert.deepEqual([seen.quests[0].title, seen.quests[0].done, seen.quests[0].time], ['Grade essays', true, null]);
  assert.deepEqual(seen.lists[0].items.map(i => i.text), ['milk', 'eggs']);
  core.undo();
  assert.equal(item('Grade').done, false);
  core.claudeApply([{ op: 'addList', name: 'GROCERIES' }]);
  assert.equal(state().lists.length, 1);
  assert.equal(core.claudeApply([{ op: 'nope' }]).message, undefined);
});

const suggest = (source, o = {}) => core.claudeApply([{ op: 'suggest', title: 'Pay water bill', date: T, link: 'https://mail.google.com/mail/#inbox/abc', source, ...o }]).results[0];
const waiting = () => core.todayView().suggested;

test('a suggestion is kept or dismissed once, and its source is never suggested again', () => {
  fresh();
  suggest('mail-1'); suggest('mail-2', { type: 'reminder' });
  assert.equal(suggest('mail-1').already, true);
  assert.equal(waiting().length, 2);
  core.keepSuggestion('s:mail-1'); core.dismissSuggestion('s:mail-2');
  assert.equal(waiting().length, 0);
  const kept = item('Pay water bill');
  assert.equal(kept.date, T);
  assert.equal(kept.links[0].url, 'https://mail.google.com/mail/#inbox/abc');
  assert.equal(suggest('mail-1').already, true);
  assert.equal(suggest('mail-2').already, true);
  assert.equal(core.claudeSnapshot().suggested.length, 0);
});

test('an answered suggestion beats a waiting copy from another device, and Undo still works', () => {
  fresh();
  suggest('mail-1');
  const early = core.dump();                       // the other device has it waiting
  core.keepSuggestion('s:mail-1');
  const done = core.dump();
  const stale = JSON.parse(early); stale.suggestions[0].updated = Date.now() + 60000; stale.savedAt += 60000;
  core.mergeRemote(JSON.stringify(stale));
  assert.equal(waiting().length, 0);
  assert.equal(state().items.length, 1);
  core.load(done);
  core.load(early); core.keepSuggestion('s:mail-1');
  const kept = core.dump();
  core.undo();
  assert.equal(waiting().length, 1);
  core.mergeRemote(kept);                          // the cloud still has the kept copy
  assert.equal(waiting().length, 1);
  assert.equal(state().items.length, 0);
  core.keepSuggestion('s:mail-1');
  assert.equal(state().items.length, 1);
});

test('an upkeep quest comes back a set time after it was finished', () => {
  fresh();
  add({ title: 'Oil change', date: addDays(T, -10), again: { every: 3, unit: 'month' } });
  const first = item('Oil change');
  core.finish(first.id);
  const next = state().items.find(i => !i.done);
  assert.equal(next.id, `${first.id}~${T}`);
  assert.ok(next.date > addDays(T, 80) && next.date < addDays(T, 95));
  assert.match(core.claudeSnapshot().quests.find(q => !q.done).repeats, /3 months after you finish/);
  core.finish(first.id);                           // marked not finished
  assert.equal(state().items.length, 1);
  core.finish(first.id);
  assert.equal(state().items.length, 2);
  core.remove(next.id);                            // deleting the next copy stops it
  core.addText('Something else');
  assert.equal(state().items.filter(i => i.title === 'Oil change').length, 1);
});

// ---------- the connector (no Mac needed) ----------
const change = (ops, o = {}) => ({ id: 'chg1', at: Date.now() - 1000, ops, ...o });
const lists = () => [{ op: 'addList', name: 'Packing' }, { op: 'addItems', list: 'packing', items: ['socks', 'soap'] }];

test('a connector change is carried out once, and two devices merge into one result', () => {
  fresh();
  add({ title: 'Grade' });
  const id = item('Grade').id, before = core.dump();
  const c = change([{ op: 'add', title: 'Call mom' }, { op: 'done', id }, ...lists(), { op: 'suggest', title: 'Renew tags', sourceId: 'mail-9' }]);
  const first = core.remoteApply([c]);
  assert.deepEqual(first.answers[0].results.map(r => r.ok), [true, true, true, true, true]);
  const one = core.dump(), xp = state().stats.xp;
  assert.ok(xp > 0);
  assert.deepEqual(core.remoteApply([c]).answers, first.answers);
  assert.equal(core.dump(), one, 'offered again: nothing changes');

  core.load(before);
  core.remoteApply([c]);
  core.mergeRemote(one);
  const s = state();
  assert.equal(s.stats.xp, xp, 'points counted once');
  assert.equal(s.items.filter(i => i.title === 'Call mom').length, 1);
  assert.equal(s.listItems.length, 2);
  assert.deepEqual(core.claudeSnapshot().sourceIds, ['mail-9']);
});

test('a device that already has the other one’s copy does not redo a change over a later edit', () => {
  fresh();
  add({ title: 'Grade' });
  const id = item('Grade').id, c = change([{ op: 'update', id, title: 'Grade essays' }]);
  core.remoteApply([c]);
  core.claudeApply([{ op: 'update', id, title: 'Grade exams' }]);
  core.remoteApply([c]);
  assert.equal(state().items[0].title, 'Grade exams');
});

test('a change naming something not synced yet waits a day before it fails', () => {
  fresh();
  const ops = [{ op: 'add', title: 'New' }, { op: 'done', id: 'elsewhere' }];
  assert.deepEqual(core.remoteApply([change(ops)]).answers, []);
  assert.equal(state().items.length, 0, 'nothing is half done');
  const late = core.remoteApply([change(ops, { at: Date.now() - 25 * HOUR })]).answers;
  assert.deepEqual(late[0].results.map(r => r.ok), [true, false]);
  assert.equal(state().items.length, 1);
});

test('the connector cannot remove, and done counts for the day Claude was asked', () => {
  fresh();
  add({ title: 'Walk', date: addDays(T, -3), repeat: { freq: 'day', every: 1, days: [], end: null } });
  const id = item('Walk').id, at = Date.now() - 24 * HOUR;
  const r = core.remoteApply([change([{ op: 'remove', id }, { op: 'done', id }], { at })]).answers[0].results;
  assert.deepEqual(r.map(x => x.ok), [false, true]);
  assert.deepEqual(Object.keys(item('Walk').hits), [today(newState(), new Date(at))]);
});
