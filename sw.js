// Service worker minimo: rende il sito installabile come app. Non salva nulla in cache,
// così ogni aggiornamento è subito visibile.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
