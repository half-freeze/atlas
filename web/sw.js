// Service worker: makes Atlas installable and lets the last map open when the server can't be reached.
// Atlas puts its version number in VERSION when it serves this file, so every update gets a fresh cache.
const VERSION = 'atlas-__ATLAS_VERSION__';
const SHELL = ['/', '/index.html', '/css/app.css', '/js/app.js', '/js/api.js', '/js/ui.js', '/js/icons.js', '/js/state.js',
  '/js/views/map.js', '/js/views/dashboard.js', '/js/views/items.js', '/js/views/flows.js', '/js/views/pages.js', '/js/views/settings.js', '/js/views/ask.js', '/js/views/help.js', '/js/views/tasks.js', '/js/views/jobs.js', '/js/guide.js', '/js/flowgroups.js',
  '/manifest.webmanifest', '/icons/icon.svg', '/icons/icon-192.png', '/fonts/inter-latin-400-normal.woff2', '/fonts/inter-latin-600-normal.woff2', '/fonts/marcellus-latin-400-normal.woff2'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/events') || url.pathname.startsWith('/api/logs')) return;
  if (url.pathname === '/api/state' || url.pathname === '/api/session') {
    // network first; keep the last good copy for offline use
    e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); } return r; }).catch(() => caches.match(e.request)));
    return;
  }
  if (url.pathname.startsWith('/api/')) return;
  // Network first, so an update shows at once; the cached copy is only for when Atlas can't be reached.
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request).then(hit => hit || caches.match('/index.html'))));
});
