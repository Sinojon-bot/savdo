// Savdo service worker — app opens and works with NO internet.
// Shell: network-first with a short timeout, then cache. API is never cached here
// (the app keeps its own offline state + queue and syncs when online).
const CACHE = 'savdo-app-v51';
const SHELL = [
  '/',
  '/index.html',
  '/i18n.js',
  '/app.js',
  '/download.html',
  '/privacy.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png'
];
const SHELL_SET = new Set(['/', '/index.html', '/i18n.js', '/app.js']);

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(c => Promise.all(SHELL.map(u => c.add(new Request(u, {cache: 'reload'})).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
}

async function networkFirst(req, key, ms) {
  const cache = await caches.open(CACHE);
  try {
    const res = await withTimeout(fetch(req, {cache: 'no-store'}), ms);
    if (res && res.ok) cache.put(key, res.clone());
    return res;
  } catch {
    const hit = await cache.match(key) || await cache.match('/index.html') || await cache.match('/');
    if (hit) return hit;
    return new Response('Offline', {status: 503, headers: {'Content-Type': 'text/plain; charset=utf-8'}});
  }
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Page navigations (any route) → app shell.
  if (req.mode === 'navigate') {
    const key = SHELL_SET.has(url.pathname) ? url.pathname : '/index.html';
    event.respondWith(networkFirst(req, key, 4000));
    return;
  }
  if (SHELL_SET.has(url.pathname)) {
    event.respondWith(networkFirst(req, url.pathname, 4000));
    return;
  }
  // Static (icons, pages): cache-first, refresh in background.
  event.respondWith(
    caches.open(CACHE).then(async cache => {
      const hit = await cache.match(req);
      const net = fetch(req).then(res => {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => null);
      return hit || (await net) || new Response('', {status: 504});
    })
  );
});
