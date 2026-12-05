// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { expect, test } from 'vitest';

const workerTemplate = readFileSync(new URL('../src/pwa/worker.js', import.meta.url), 'utf8');
const sri = text => 'sha256-' + createHash('sha256').update(text, 'utf8').digest('base64');
const urlOf = req => req instanceof URL ? req.href : typeof req === 'string' ? req : req.url;

function createHarness({ version, entries, initialCaches = {}, fetchImpl }) {
  const listeners = new Map();
  const store = new Map();
  for (const [cacheName, items] of Object.entries(initialCaches)) {
    const map = new Map();
    for (const [url, body] of Object.entries(items)) map.set(url, new Response(body, { status: 200 }));
    store.set(cacheName, map);
  }
  const caches = {
    async open(name) {
      if (!store.has(name)) store.set(name, new Map());
      const map = store.get(name);
      return {
        match: async req => {
          const key = typeof req === 'string' ? req : req.url;
          const res = map.get(key);
          return res ? res.clone() : undefined;
        },
        put: async (req, res) => {
          const key = typeof req === 'string' ? req : req.url;
          map.set(key, res.clone());
        },
        addAll: async reqs => {
          for (const req of reqs) {
            const res = await fetchImpl(req);
            if (!res.ok) throw new Error('fetch failed');
            map.set(typeof req === 'string' ? req : req.url, res.clone());
          }
        },
      };
    },
    keys: async () => [...store.keys()],
    delete: async name => store.delete(name),
    match: async () => undefined,
  };
  const self = {
    registration: { scope: 'https://liuyao.1eak.me/' },
    crypto: globalThis.crypto?.subtle ? globalThis.crypto : webcrypto,
    clients: { claim: async () => {}, matchAll: async () => [] },
    addEventListener(type, fn) { listeners.set(type, fn); },
  };
  const source = workerTemplate.replace('/*__RELEASE__*/ null', JSON.stringify({ version, entries }));
  const run = new Function('self', 'caches', 'fetch', 'Request', 'Response', 'URL', 'btoa', source);
  run(self, caches, fetchImpl, Request, Response, URL, globalThis.btoa);
  return {
    store,
    async triggerInstall() {
      let pending;
      listeners.get('install')({ waitUntil: p => { pending = p; } });
      await pending;
    },
  };
}

test('PWA worker reuses verified SRI entries across releases and skips unchanged large fonts', async () => {
  const fontUrl = 'https://liuyao.1eak.me/assets/NotoSerifSC-v1.woff2';
  const jsUrl = 'https://liuyao.1eak.me/assets/index-v2.js';
  const fontBody = 'FONT_BYTES_UNCHANGED';
  const jsBody = 'console.log("v2");';
  const fetched = [];
  const harness = createHarness({
    version: 'v2-hash',
    entries: [
      { path: './assets/NotoSerifSC-v1.woff2', integrity: sri(fontBody) },
      { path: './assets/index-v2.js', integrity: sri(jsBody) },
    ],
    initialCaches: {
      'liuyao-pwa:https://liuyao.1eak.me/:v1-hash': {
        [fontUrl]: fontBody,
      },
    },
    fetchImpl: async req => {
      const url = urlOf(req);
      fetched.push(url);
      if (url === 'https://liuyao.1eak.me/') {
        return new Response('<meta name="liuyao-build" content="v2-hash">', { status: 200 });
      }
      if (url === jsUrl) return new Response(jsBody, { status: 200 });
      throw new Error('Unexpected fetch: ' + url);
    },
  });

  await harness.triggerInstall();
  expect(fetched).toEqual(['https://liuyao.1eak.me/', jsUrl]);
  const v2Cache = harness.store.get('liuyao-pwa:https://liuyao.1eak.me/:v2-hash');
  expect(await v2Cache.get(fontUrl).text()).toBe(fontBody);
  expect(await v2Cache.get(jsUrl).text()).toBe(jsBody);
});

test('PWA worker rejects tampered prior cache entry and falls back to network fetch', async () => {
  const fontUrl = 'https://liuyao.1eak.me/assets/NotoSerifSC-v1.woff2';
  const expectedBody = 'REAL_FONT_BYTES';
  const fetched = [];
  const harness = createHarness({
    version: 'v2-hash',
    entries: [{ path: './assets/NotoSerifSC-v1.woff2', integrity: sri(expectedBody) }],
    initialCaches: {
      'liuyao-pwa:https://liuyao.1eak.me/:v1-hash': {
        [fontUrl]: 'TAMPERED_FONT_BYTES',
      },
    },
    fetchImpl: async req => {
      const url = urlOf(req);
      fetched.push(url);
      if (url === 'https://liuyao.1eak.me/') {
        return new Response('<meta name="liuyao-build" content="v2-hash">', { status: 200 });
      }
      if (url === fontUrl) return new Response(expectedBody, { status: 200 });
      return new Response('not found', { status: 404 });
    },
  });

  await harness.triggerInstall();
  expect(fetched).toEqual(['https://liuyao.1eak.me/', fontUrl]);
  const v2Cache = harness.store.get('liuyao-pwa:https://liuyao.1eak.me/:v2-hash');
  expect(await v2Cache.get(fontUrl).text()).toBe(expectedBody);
});

test('PWA worker cleans up partial cache when a new asset fetch fails', async () => {
  const harness = createHarness({
    version: 'v2-fail',
    entries: [{ path: './assets/missing.js', integrity: sri('abc') }],
    fetchImpl: async req => {
      const url = urlOf(req);
      if (url === 'https://liuyao.1eak.me/') {
        return new Response('<meta name="liuyao-build" content="v2-fail">', { status: 200 });
      }
      return new Response('missing', { status: 404 });
    },
  });

  await expect(harness.triggerInstall()).rejects.toThrow(/Offline asset fetch failed/);
  expect(harness.store.has('liuyao-pwa:https://liuyao.1eak.me/:v2-fail')).toBe(false);
});
