// Everything the connector keeps, in one Durable Object: the last copy of the
// open quests and lists, the changes waiting for the app, and hashes of the
// devices' keys.

import { DurableObject } from 'cloudflare:workers';
import { check, addedId } from './ops.js';
import { random, sha256 } from './util.js';

const LEASE = 2 * 60e3, KEEP = 7 * 864e5, MAX_WAITING = 500;

export class Store extends DurableObject {
  async #changes() { return [...(await this.ctx.storage.list({ prefix: 'change:' })).values()]; }

  async read() {
    const copy = await this.ctx.storage.get('copy');
    const all = await this.#changes();
    return {
      connected: !!(await this.ctx.storage.list({ prefix: 'device:', limit: 1 })).size,
      asOf: copy?.at || null,
      outpost: copy?.data || null,
      waiting: all.filter(c => !c.doneAt).map(({ id, at, ops }) => ({ id, at: new Date(at).toISOString(), ops })),
      failed: all.filter(c => c.failed).map(({ at, failed }) => ({ at: new Date(at).toISOString(), failed })),
    };
  }

  // Returns {error} rather than throwing, so the message survives the call.
  async add(ops) {
    const copy = await this.ctx.storage.get('copy');
    if (!copy) return { error: 'Outpost isn’t connected yet. In Outpost, open Settings and connect Claude.' };
    const waiting = (await this.#changes()).filter(c => !c.doneAt);
    if (waiting.length >= MAX_WAITING) return { error: 'Too many changes are waiting. Open Outpost so it can collect them.' };
    const id = Date.now().toString(36).padStart(9, '0') + random(6);
    let clean;
    try { clean = check(ops, id, copy.data, waiting); } catch (e) { return { error: e.message }; }
    await this.ctx.storage.put(`change:${id}`, { id, at: Date.now(), ops: clean });
    return { id, ids: clean.map((o, n) => o.op === 'add' ? addedId(id, n) : null) };
  }

  async sync(key, { device, savedAt, snapshot, results }) {
    const hash = await sha256(key);
    if (!(await this.ctx.storage.get(`device:${hash}`))) return null;
    const now = Date.now();
    for (const r of Array.isArray(results) ? results : []) {
      const change = await this.ctx.storage.get(`change:${r?.id}`);
      if (!change || change.doneAt) continue;
      const failed = (Array.isArray(r.results) ? r.results : []).flatMap((x, n) => x?.ok === false ? [{ op: change.ops[n], error: String(x.error).slice(0, 200) }] : []);
      await this.ctx.storage.put(`change:${r.id}`, { id: change.id, at: change.at, ops: change.ops, doneAt: now, ...(failed.length ? { failed } : {}) });
    }
    // a device that is behind must not replace a newer copy
    const copy = await this.ctx.storage.get('copy');
    if (snapshot && typeof snapshot === 'object' && (!copy || (savedAt || 0) >= copy.savedAt)) {
      await this.ctx.storage.put('copy', { at: new Date(now).toISOString(), savedAt: savedAt || 0, data: snapshot });
    }
    const all = await this.#changes();
    for (const c of all) if (c.doneAt && now - c.doneAt > KEEP) await this.ctx.storage.delete(`change:${c.id}`);
    // One device at a time, so changes are applied once and in order. A change
    // is handed out once: if the device doesn't report it, another device may
    // take it when the lease ends, and this one only after another lease's time.
    const waiting = all.filter(c => !c.doneAt);
    if (waiting.some(c => c.leaseUntil > now && c.leasedTo !== device)) return { changes: [] };
    const free = waiting.filter(c => !(c.leasedTo === device && now < c.leaseUntil + LEASE));
    for (const c of free) await this.ctx.storage.put(`change:${c.id}`, { ...c, leasedTo: device, leaseUntil: now + LEASE });
    return { changes: free.map(({ id, at, ops }) => ({ id, at, ops })) };
  }

  // Turning the connector off on the last device removes the copy too.
  async unlink(key) {
    if (!(await this.ctx.storage.delete(`device:${await sha256(key)}`))) return false;
    if (!(await this.ctx.storage.list({ prefix: 'device:', limit: 1 })).size) {
      for (const name of ['copy', ...(await this.ctx.storage.list({ prefix: 'change:' })).keys()]) await this.ctx.storage.delete(name);
    }
    return true;
  }

  // Short-lived, single-use values for connecting a device.
  async keep(kind, token, value, seconds) {
    const now = Date.now();
    for (const [name, v] of await this.ctx.storage.list({ prefix: 'once:' })) if (v.until < now) await this.ctx.storage.delete(name);
    await this.ctx.storage.put(`once:${kind}:${await sha256(token)}`, { value, until: now + seconds * 1000 });
  }

  async take(kind, token) {
    const name = `once:${kind}:${await sha256(token)}`, found = await this.ctx.storage.get(name);
    if (!found) return null;
    await this.ctx.storage.delete(name);
    return found.until > Date.now() ? found.value : null;
  }

  async newDevice() {
    const key = random(32);
    await this.ctx.storage.put(`device:${await sha256(key)}`, { at: new Date().toISOString() });
    return key;
  }
}
