// Service Worker ligero para la tienda pública (100% compatible con Firebase Spark).
// - Estrategia red-primero para activos estáticos propios del mismo origen.
// - Nunca intercepta /admin, /__/auth, Firestore, Google Auth, Cloudinary ni Cloudflare Workers.
const CACHE_NAME = 'cris-store-shell-v5';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/tailwind.css',
  '/storefront.css',
  '/home-enhancements.css',
  '/product-detail.css',
  '/fontawesome-store.css',
  '/favicon.ico',
  '/favicon.png',
  '/favicon-48.png',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/manifest.webmanifest',
  '/product-placeholder.svg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(SHELL_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/admin') || url.pathname.startsWith('/__/')) return;

  // Red-primero: siempre entrega la versión más reciente en línea y usa caché como respaldo sin conexión.
  event.respondWith(
    fetch(request)
      .then(response => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => undefined);
        }
        return response;
      })
      .catch(() => caches.match(request).then(cached => cached || (request.mode === 'navigate' ? caches.match('/index.html') : undefined)))
  );
});
