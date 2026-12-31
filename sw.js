// Offline support. App files: try the network first (so updates show up),
// fall back to the saved copy when there is no signal.
// Food lookups (Open Food Facts) are never cached here.
const CACHE = 'bigoh-v41';
const IMG_CACHE = 'bigoh-exercise-images';
// 3D exercise files are big and only downloaded when opened. Raise this number if files in three-d/ change.
const MOVES_CACHE = 'bigoh-3d-1';
const FILES = [
  './', './index.html', './manifest.webmanifest', './zxing.min.js', './exercises.json', './basic-foods.json',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== IMG_CACHE && k !== MOVES_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Exercise pictures: keep a copy after the first view so they work offline.
  if (e.request.method === 'GET' && url.hostname === 'raw.githubusercontent.com' && url.pathname.startsWith('/yuhonas/free-exercise-db/')) {
    e.respondWith(caches.open(IMG_CACHE).then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((res) => { if (res.ok || res.type === 'opaque') c.put(e.request, res.clone()); return res; }))));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  // 3D exercises: keep each file after the first view so it opens fast and works offline.
  if (url.pathname.includes('/three-d/')) {
    e.respondWith(caches.open(MOVES_CACHE).then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((res) => { if (res.status === 200) c.put(e.request, res.clone()); return res; }))));
    return;
  }
  e.respondWith(
    // no-cache: always ask GitHub if there is a newer copy (it otherwise keeps an old one for 10 minutes)
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
  );
});
