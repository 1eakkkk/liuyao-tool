/* The production build replaces this value with the exact deployed file digests. */
const release = /*__RELEASE__*/ null;
const scope = new URL(self.registration.scope);
const shell = new URL('./', scope);
const indexPath = new URL('./index.html', scope).pathname;
const cachePrefix = `liuyao-pwa:${scope.href}:`;
const cacheName = cachePrefix + release.version;
const entries = release.entries.map(({path, integrity}) => ({url: new URL(path, scope), integrity}));
const staticUrls = new Set(entries.map(({url}) => url.href));
const fingerprintedPath = new URL('./assets/', scope).pathname;

async function integrityMatches(response, expected) {
  if (!self.crypto?.subtle || typeof expected !== 'string' || !expected.startsWith('sha256-')) return false;
  const digest = await self.crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer());
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return 'sha256-' + btoa(binary) === expected;
}

async function matchVerifiedFromPrior(priorCaches, href, integrity) {
  for (const prior of priorCaches) {
    const cached = await prior.match(href);
    if (cached && cached.ok && await integrityMatches(cached, integrity)) return cached;
  }
  return null;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    try {
      const html = await fetch(shell, {cache: 'reload', credentials: 'omit'});
      // The hosting layer can append analytics to HTML without changing the release.
      const marker = `<meta name="liuyao-build" content="${release.version}">`;
      if (!html.ok || !(await html.clone().text()).includes(marker)) throw new Error('Offline shell does not match this build');
      const priorNames = (await caches.keys()).filter(name => name.startsWith(cachePrefix) && name !== cacheName);
      const priorCaches = await Promise.all(priorNames.map(name => caches.open(name)));
      await Promise.all(entries.map(async ({url, integrity}) => {
        const reused = await matchVerifiedFromPrior(priorCaches, url.href, integrity);
        if (reused) {
          await cache.put(url.href, reused);
          return;
        }
        const response = await fetch(new Request(url, {cache: 'reload', credentials: 'omit', integrity}));
        if (!response.ok) throw new Error(`Offline asset fetch failed: ${url.pathname}`);
        await cache.put(url.href, response);
      }));
      await cache.put(shell.href, html);
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'SKIP_WAITING' || !event.source || !event.ports[0]) return;
  // An explicit refresh must never switch the worker underneath another window.
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const other = windows.some(client => client.id !== event.source.id && client.url.startsWith(scope.href));
    event.ports[0].postMessage({accepted: !other});
    if (!other) await self.skipWaiting();
  })());
});

async function networkFirst(request, fallback) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  let response;
  try {
    response = await fetch(request, {cache: 'no-cache', signal: controller.signal});
    if (response.status < 500) return response;
  } catch {
    // A rejected or timed-out network request can use the pinned offline copy.
  } finally {
    clearTimeout(timer);
  }
  const cached = await caches.match(fallback, {cacheName});
  return cached ?? response ?? Response.error();
}

self.addEventListener('fetch', event => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== scope.origin || request.headers.has('authorization')) return;
  if (request.mode === 'navigate' && (url.pathname === shell.pathname || url.pathname === indexPath)) {
    // Only the cache lookup uses the canonical shell. The original URL, including ?c=&t=, stays live.
    event.respondWith(networkFirst(request, shell.href));
    return;
  }
  if (!request.destination || !staticUrls.has(url.href)) return;
  if (url.pathname.startsWith(fingerprintedPath)) {
    event.respondWith(caches.match(url.href, {cacheName}).then(cached => cached ?? fetch(request)));
  } else {
    event.respondWith(networkFirst(request, url.href));
  }
});
