// Radgammon's service worker: makes the app installable and quick to open. Pages come from the
// network first (falling back to the last copy when offline); the built files, sounds, icons and
// fonts come from the cache first, filled as they're used (also the computer player's networks, so
// it plays offline). The multiplayer API is never cached.
const CACHE = 'radgammon-v3'; // bump to refresh cached files (e.g. new icons)
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** From the cache if it's there, else the network (keeping a copy). */
async function cacheFirst(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') (await caches.open(CACHE)).put(req, res.clone());
  return res;
}

/** From the network (keeping a copy), else the last copy, else the app's page. */
async function networkFirst(req) {
  try {
    const res = await fetch(req);
    if (res.ok) (await caches.open(CACHE)).put('/', res.clone());
    return res;
  } catch {
    return (await caches.match('/')) ?? Response.error();
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin && url.pathname.startsWith('/api/')) return; // live game traffic
  if (req.mode === 'navigate') return e.respondWith(networkFirst(req));
  const fonts = url.host === 'fonts.googleapis.com' || url.host === 'fonts.gstatic.com';
  const ours =
    url.origin === location.origin &&
    /^\/(assets|sounds|ai)\/|\.(png|svg|ico|webmanifest)$/.test(url.pathname);
  if (fonts || ours) e.respondWith(cacheFirst(req));
});
