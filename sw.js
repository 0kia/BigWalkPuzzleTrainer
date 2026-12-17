// Offline support: keeps the whole app on the phone so it opens instantly and works without signal.
// When you change any file, bump VERSION so installed copies fetch the new files.
const VERSION = 'v1';
const CACHE = 'trainer-' + VERSION;

const IMAGES = [];
for (const set of ['Symbols', 'Squiggles', 'Poses']) {
  for (let i = 1; i <= 9; i++) IMAGES.push(set + '/' + i + '.png');
}
const FILES = ['./', 'index.html', 'styles.css', 'script.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', ...IMAGES];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Cache first; anything not cached yet (such as the Google font) is fetched once and saved.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => cached || fetch(event.request).then((response) => {
      if (response.ok || response.type === 'opaque') {
        const copy = response.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, copy));
      }
      return response;
    }))
  );
});
