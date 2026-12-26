// JavaScriptCore has no URL class. This covers what js/links.js and
// js/places.js use: href, protocol, hostname and searchParams.get.
const dec = s => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };
class MiniURL {
  constructor(raw) {
    const m = String(raw).trim().match(/^([a-z][a-z0-9+.-]*:)\/\/(?:[^/?#@]*@)?([^/?#:\s]+)(:\d+)?([^?#\s]*)(\?[^#\s]*)?(#\S*)?$/i);
    if (!m) throw new TypeError('Invalid URL');
    const [, protocol, host, port = '', path, search = '', hash = ''] = m;
    this.protocol = protocol.toLowerCase();
    this.hostname = host.toLowerCase();
    this.search = search;
    this.href = `${this.protocol}//${this.hostname}${port}${path || '/'}${search}${hash}`;
    const q = search.slice(1).split('&').filter(Boolean).map(p => { const i = p.indexOf('='); return i < 0 ? [dec(p), ''] : [dec(p.slice(0, i)), dec(p.slice(i + 1))]; });
    this.searchParams = { get: k => { const hit = q.find(([n]) => n === k); return hit ? hit[1] : null; } };
  }
}
globalThis.URL ||= MiniURL;
export { MiniURL };
