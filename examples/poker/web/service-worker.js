// Heads Up service worker: offline app shell.
// Code (HTML, JS, CSS, JSON) is network-first, so a deploy shows up on the
// next load and poker-web.js and the bundle never drift apart. Images and
// fonts are cache-first. The game runs entirely in the page, so there's no
// server traffic to leave alone beyond this folder.
const CACHE_PREFIX = 'heads-up-';
const CACHE_NAME = 'heads-up-v2';
// Exactly what index.html, styles.css and poker-web.js load.
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './styles.css',
  './poker-web.js',
  './poker.bundle.min.js',
  './automerge.wasm',
  './manifest.json',
  './fonts/fraunces-var.woff2',
  './fonts/fraunces-600-italic.woff2',
  './fonts/instrument-sans-400.woff2',
  './fonts/instrument-sans-600.woff2',
  './icons/favicon.ico',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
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
      .filter((name) => name !== CACHE_NAME && name.startsWith(CACHE_PREFIX))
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

// index.html requests styles.css and poker-web.js with ?v= cache-busting
// queries; fall back to the precached copy without the query when offline.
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
  const scope = new URL('./', self.location.href).pathname;
  if (!url.pathname.startsWith(scope)) return;

  if (request.mode === 'navigate' ||
      ['document', 'script', 'style', 'manifest'].includes(request.destination) ||
      /\.(?:html?|m?js|css|json|webmanifest|wasm)$/i.test(url.pathname)) {
    event.respondWith(networkFirst(request));
  } else if (['image', 'font'].includes(request.destination) ||
             /\.(?:avif|gif|ico|jpe?g|png|svg|webp|woff2?)$/i.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});
