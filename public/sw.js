// Radgammon's service worker: makes the app installable and quick to open. Pages come from the
// network first (falling back to the last copy when offline); the built files, sounds, icons and
// fonts come from the cache first, filled as they're used (also the computer player's networks, so
// it plays offline). The multiplayer API is never cached.
// It also shows turn notifications (Web Push from the server, see src/notify.js) and opens the game
// when one is tapped.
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

// A turn notification from the server: { title, body, url, tag }. One per game (the tag), replaced
// by the next.
self.addEventListener('push', (e) => {
  let data = {};
  try {
    data = e.data?.json() ?? {};
  } catch {
    // not ours
  }
  e.waitUntil(
    self.registration.showNotification(data.title || 'Radgammon', {
      body: data.body || 'It’s your turn',
      icon: '/icon-192.png',
      badge: '/favicon-48.png',
      tag: data.tag,
      renotify: true,
      data: { url: data.url || '/' },
    }),
  );
});

// Tapped: open the game (in the app's window if it's open, else a new one).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (win) {
        await win.focus();
        return win.navigate(url).catch(() => self.clients.openWindow(url));
      }
      return self.clients.openWindow(url);
    })(),
  );
});
