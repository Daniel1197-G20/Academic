const CACHE_PREFIX = 'sabihub-static-';
const CACHE_NAME = `${CACHE_PREFIX}v1`;
const APP_SHELL = [
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/sabihub-192.png',
  '/icons/sabihub-512.png',
  '/icons/sabihub-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-32.png',
  '/icons/sabihub-app.svg',
  '/icons/sabihub-favicon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL);
    // The worker is registered after the first page has loaded. Discover the
    // current Vite entry bundles during installation so the first controlled
    // visit can also start offline. Lazy chunks are cached as they are used.
    try {
      const shellResponse = await fetch('/', { cache: 'no-store' });
      if (shellResponse.ok) {
        const markup = await shellResponse.text();
        const assets = [...markup.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)]
          .map((match) => match[1]);
        await Promise.all(assets.map(async (asset) => {
          try {
            const response = await fetch(asset, { cache: 'no-store' });
            if (response.ok && response.type === 'basic') await cache.put(asset, response);
          } catch { /* One optional bundle must not prevent worker installation. */ }
        }));
      }
    } catch { /* Offline fallback and icons remain available if shell fetch fails. */ }
    // First install can activate immediately; updates wait for the user.
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => (key.startsWith(CACHE_PREFIX) || key.startsWith('studora-static-') || key.startsWith('studora-shell-')) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const actionPath = typeof event.notification.data?.actionPath === 'string'
    ? event.notification.data.actionPath
    : '/';
  const target = new URL(actionPath, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('navigate' in client) await client.navigate(target.href);
      return client.focus();
    }
    return self.clients.openWindow(target.href);
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API, auth, storage, realtime, payment, or user-specific data.
  if (/^\/(api|auth|rest\/v1|storage\/v1|functions\/v1|realtime\/v1)(\/|$)/.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    // Bypass the browser's HTTP cache so an offline reload cannot masquerade
    // as an online navigation with an old index document.
    event.respondWith(fetch(request, { cache: 'no-store' }).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match('/offline.html')) || Response.error();
    }));
    return;
  }

  const isHashedBuildAsset = url.pathname.startsWith('/assets/');
  const isStaticPublicAsset = url.pathname.startsWith('/icons/') || url.pathname.startsWith('/fonts/') ||
    url.pathname.startsWith('/campus-background');
  if (!isHashedBuildAsset && !isStaticPublicAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) return cached;

    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      await cache.put(request, response.clone());
    }
    return response;
  })());
});
