// Cuttle service worker: offline app shell.
// App code is network-first (so deploys show up on the next load), images and
// fonts are cache-first. The WebSocket to the game server is never touched,
// and nothing from it is cached.
const CACHE_PREFIX = 'cuttle-';
const CACHE_NAME = 'cuttle-v3';
const APP_SCRIPT = './cuttle-web.js';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './styles.css',
  APP_SCRIPT,
  './CuttleGame.bundle.min.js',
  './manifest.json',
  './cards-sprite.webp',
  './cards-sprite@2x.webp',
  './fonts/big-shoulders-display-800.woff2',
  './fonts/atkinson-hyperlegible-next-400.woff2',
  './fonts/atkinson-hyperlegible-next-700.woff2',
  './favicon.ico',
  './icons/icon.svg',
  './icon-192.png',
  './icon-512.png',
  './icons/icon-maskable-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(ASSETS_TO_CACHE.map((url) => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function fetchAndCache(cache, request, options) {
  const response = await fetch(request, options);
  if (response.ok && response.type === 'basic') {
    // A failed cache write should not break a good network response.
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

// index.html and cuttle-web.js are requested with ?v= cache-busting queries;
// fall back to the precached copy without the query when offline.
async function matchIgnoringVersion(cache, request) {
  return (await cache.match(request)) || cache.match(request, { ignoreSearch: true });
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    return await fetchAndCache(cache, request, { cache: 'no-cache' });
  } catch (error) {
    const cached = await matchIgnoringVersion(cache, request);
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  return (await matchIgnoringVersion(cache, request)) || fetchAndCache(cache, request);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  // Only this app's folder; leave anything else on the origin (like /ws) alone.
  const scope = new URL('./', self.location.href).pathname;
  if (!url.pathname.startsWith(scope)) return;

  if (request.mode === 'navigate' ||
      ['document', 'script', 'style', 'manifest'].includes(request.destination) ||
      /\.(?:html?|m?js|css|json|webmanifest)$/i.test(url.pathname)) {
    event.respondWith(networkFirst(request));
  } else if (['image', 'font'].includes(request.destination) ||
             /\.(?:avif|gif|ico|jpe?g|png|svg|webp|woff2?)$/i.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});
