/* =====================================================================
   BET CAPITAL — sw.js (service worker)

   Mette in cache la shell dell'app, così funziona anche offline.
   Strategia: cache-first per i file locali, rete per il resto.
   Ogni modifica ai file dell'app va accompagnata dall'aumento di
   CACHE_VERSION, altrimenti i browser continueranno a usare i file vecchi.
   ===================================================================== */

'use strict';

const CACHE_VERSION = 'bet-capital-v1';
const CACHE_NAME = CACHE_VERSION;

// Percorsi relativi: funzionano sia in radice sia in una sottocartella di GitHub Pages.
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './script.js',
  './manifest.json',
  './icon.svg',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key.startsWith('bet-capital-') && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;

  // Gestisce solo le richieste GET dello stesso dominio.
  // Font e altri domini esterni passano dalla rete senza cache.
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached => {
      if (cached) return cached;
      return fetch(req)
        .then(res => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});