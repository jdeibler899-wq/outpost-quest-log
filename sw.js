// Offline cache for the installed web app. Network first for the page so
// updates show up, cache fallback when offline.
const CACHE = 'outpost-v16';
const FILES = ['./', 'index.html', 'css/app.css', 'css/fx.css', 'css/field.css', 'js/fx.js', 'js/app.js', 'js/game.js', 'js/parser.js', 'js/dates.js', 'js/store.js', 'js/ics.js', 'js/sync.js', 'js/repeat.js', 'js/icons.js', 'js/inbox.js', 'css/inbox.css', 'js/firebase-config.js', 'js/vendor/firebase.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-180.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  // Only this site's own files. Sign-in and sync traffic to Google goes
  // straight to the network, untouched.
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // no-cache: always ask the server whether a file changed, so a new version
  // shows on the next load instead of up to 10 minutes later.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});
