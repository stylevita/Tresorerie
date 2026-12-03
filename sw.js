// Mode hors connexion : garde les fichiers de l'appli sur le téléphone.
// Stratégie « réseau d'abord » : la dernière version est prise si le réseau répond, sinon la copie locale.
// cache: 'no-cache' : toujours revalider auprès du serveur, pour que les mises à jour arrivent tout de suite.
const CACHE = 'tresorerie-v0.15.0';
const SHELL = ['./', './index.html', './styles.css', './app.js', './config.js', './lib/db.js', './lib/core.js', './lib/store.js', './lib/photo.js', './lib/ocr.js', './lib/backup.js', './lib/xlsx.js', './lib/ics.js', './lib/lock.js', './lib/onedrive.js', './lib/gdrive.js', './lib/cloud.js', './lib/platform.js', './manifest.webmanifest', './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Microsoft, Google : jamais en cache
  e.respondWith(
    fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
