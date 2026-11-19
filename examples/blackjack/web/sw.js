const CACHE_NAME = 'blackjack-v6';
const APP_SCRIPT = './blackjack-web.js';
const GOOGLE_FONTS_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './styles.css',
  APP_SCRIPT,
  './BlackjackGame.bundle.min.js',
  './manifest.json',
  './cards-sprite.webp',
  './cards-sprite@2x.webp',
  './icons/icon.svg',
  './icons/icon-96.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './ai-agents-browser.js',
  './multiplayer-blackjack-game.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const reload = (url) => new Request(url, { cache: 'reload' });
    await cache.addAll(ASSETS_TO_CACHE.map(reload));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name.startsWith('blackjack-') && name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    }).then(() => self.clients.claim())
  );
});

async function fetchAndCache(cache, request, options) {
  const response = await fetch(request, options);
  if (response.ok) {
    // A failed cache write should not prevent a successful network response.
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

async function networkFirst(request, url) {
  const cache = await caches.open(CACHE_NAME);
  try {
    return await fetchAndCache(cache, request, { cache: 'no-cache' });
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;

    if (request.mode === 'navigate') {
      const fallback = await cache.match('./index.html');
      if (fallback) return fallback;
    } else if (url.pathname === new URL(APP_SCRIPT, self.location.href).pathname) {
      // The page can append a version query to the precached entry script.
      const fallback = await cache.match(APP_SCRIPT);
      if (fallback) return fallback;
    }
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  return (await cache.match(request)) || fetchAndCache(cache, request);
}

function staleWhileRevalidate(event) {
  const { request } = event;
  const cache = caches.open(CACHE_NAME);
  // Google Fonts supports CORS; use it so even the stylesheet response has a
  // readable status rather than being opaque.
  const refresh = cache.then((store) => fetchAndCache(store, request, {
    cache: 'no-cache',
    mode: 'cors',
    credentials: 'omit'
  }));
  event.waitUntil(refresh.catch(() => {}));
  return cache.then(async (store) => (await store.match(request)) || refresh);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol === 'https:' && GOOGLE_FONTS_HOSTS.has(url.hostname)) {
    event.respondWith(staleWhileRevalidate(event));
  } else if (url.origin === self.location.origin) {
    if (request.mode === 'navigate' ||
        ['document', 'script', 'style', 'manifest', 'json'].includes(request.destination) ||
        /\.(?:html?|[cm]?js|css|json|webmanifest)$/i.test(url.pathname)) {
      event.respondWith(networkFirst(request, url));
    } else if (request.destination === 'image' ||
               /\.(?:avif|gif|ico|jpe?g|png|svg|webp)$/i.test(url.pathname)) {
      event.respondWith(cacheFirst(request));
    }
  }
});
