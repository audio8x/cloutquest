const SHELL_CACHE = 'cloutquest-shell-v10';
const VIDEO_CACHE = 'cloutquest-videos-v1';
const MAX_CACHED_VIDEO_ENTRIES = 16;

const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== VIDEO_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

async function trimVideoCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHED_VIDEO_ENTRIES) return;
  const toDelete = keys.slice(0, keys.length - MAX_CACHED_VIDEO_ENTRIES);
  await Promise.all(toDelete.map((req) => cache.delete(req)));
}

/**
 * Cache video range requests keyed by URL + Range header so prefetched 512 KB heads
 * and previously watched video segments serve straight from local device cache on iPhone Safari & Android!
 */
async function handleVideoFetch(request) {
  const range = request.headers.get('range') || 'full';
  // Skip tiny 2-byte Safari probe from polluting cache slots; let fast server LRU answer it
  if (range === 'bytes=0-1') {
    return fetch(request);
  }

  const cacheKey = new Request(`${request.url}#range=${encodeURIComponent(range)}`, { method: 'GET' });
  try {
    const cache = await caches.open(VIDEO_CACHE);
    const cached = await cache.match(cacheKey);
    if (cached) {
      return cached;
    }

    const response = await fetch(request);
    if (response.status === 200 || response.status === 206) {
      const contentLen = Number(response.headers.get('content-length') || 0);
      // Cache fast-start heads & watched range segments up to 2.5 MB each
      if (contentLen > 0 && contentLen <= 2_600_000) {
        cache.put(cacheKey, response.clone()).then(() => trimVideoCache(cache)).catch(() => {});
      }
    }
    return response;
  } catch {
    return fetch(request);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/media/video/')) {
    event.respondWith(handleVideoFetch(request));
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && (request.mode === 'navigate' || url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/'))) {
          const clone = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match('/')))
  );
});
