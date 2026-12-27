// Tramontane : mises à jour automatiques + fonctionnement hors ligne.
// Réseau d'abord (sans cache HTTP) : chaque ouverture récupère la dernière version publiée ;
// sans réseau, on sert la copie gardée dans le téléphone.
const C = 'tramontane-app';
const SHELL = ['./', 'index.html', 'app.js', 'style.css', 'manifest.json', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'img/logo.webp', 'img/soleil.webp', 'img/soleil-nuage.webp', 'img/nuageux.webp', 'img/averses.webp', 'img/pluie.webp', 'img/neige.webp', 'img/orage.webp', 'img/brouillard.webp', 'img/vent.webp', 'img/nuit-claire.webp', 'img/nuit-nuages.webp', 'img/nuit-averses.webp'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).catch(() => {})); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-store' })
      .then(r => { if (r.ok) { const cp = r.clone(); caches.open(C).then(c => c.put(e.request, cp)); } return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
