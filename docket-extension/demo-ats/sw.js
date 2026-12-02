/* Service worker that answers the mock Greenhouse API. Any request from this page to ./api/... is caught
   here and answered by harvest-mock.js; everything else goes to the network as usual. */
importScripts('data.js?v=0.6.1', 'harvest-mock.js?v=0.6.1');   // versioned so an update never runs on stale files

const BASE = new URL('./api', self.registration.scope).pathname;   // e.g. /docket-extension/demo-ats/api

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin === self.location.origin && url.pathname.startsWith(BASE + '/')) {
    e.respondWith(self.HarvestMock.handle(e.request, BASE).catch((err) =>
      new Response(JSON.stringify({ message: 'Mock error', detail: String(err) }), { status: 500, headers: { 'Content-Type': 'application/json' } })));
  }
});
