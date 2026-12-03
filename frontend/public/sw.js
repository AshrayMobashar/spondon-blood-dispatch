/* Spondon service worker: makes the app installable and quick to open on a
 * weak connection. Deliberately small and conservative:
 *
 *  - Only this site's own files are cached. The API lives on another origin and
 *    is never touched, so request lists, pings and tracking are always live.
 *  - Page loads are network-first: a fresh deploy is picked up immediately, and
 *    the cached app shell is used only when the network is unavailable.
 *  - Build assets (/assets/*, content-hashed by Vite) are cache-first, since a
 *    hashed file never changes.
 *
 * Bump VERSION to drop every old cache on the next visit.
 */
const VERSION = 'spondon-v1'
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return   // API, map tiles, fonts: browser default

  // Page loads (any SPA route): network first, cached shell when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone()
          caches.open(VERSION).then((c) => c.put('/', copy))
          return res
        })
        .catch(() => caches.match('/')),
    )
    return
  }

  // Hashed build assets: cache first.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone()
          caches.open(VERSION).then((c) => c.put(req, copy))
        }
        return res
      })),
    )
  }
})
