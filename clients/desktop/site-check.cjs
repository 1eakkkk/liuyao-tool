const { test } = require('node:test');
const assert = require('node:assert/strict');
const { safeUrl, parseSite, candidates, sameOrigin, resolveConfig, probeSiteReachability, CONFIG_URL } = require('./site.cjs');
const current = 'https://liuyao.1eak.me/';
test('configuration validation and fallback order', () => {
  const cfg = parseSite({ schema: 1, url: current, fallbackUrl: 'https://example.com/liuyao/' });
  assert.deepEqual(candidates(null, cfg), [current, 'https://example.com/liuyao/']);
  assert.deepEqual(candidates('https://custom.example/', cfg), ['https://custom.example/', current, 'https://example.com/liuyao/']);
  assert.equal(parseSite({ schema: 2, url: current }), null);
  assert.equal(parseSite({ schema: 1, url: current, fallbackUrl: 'http://bad.test/' }), null);
  assert.deepEqual(candidates(current, parseSite({ schema: 1, url: current, fallbackUrl: current })), [current]);
});
test('only HTTPS root/path addresses without credentials, queries or fragments', () => {
  for (const bad of ['http://example.com', 'file:///tmp/x', 'javascript:alert(1)', 'https://u:p@example.com', 'https://example.com/#x', 'https://example.com/?key=secret', 'bad', null]) assert.equal(safeUrl(bad), null);
  assert.equal(safeUrl('https://example.com/site'), 'https://example.com/site');
  assert(sameOrigin(current, current + '?x=1'));
  assert(!sameOrigin(current, 'https://liuyao.1eak.me.evil.test/'));
});
test('trusted remote configuration rejects errors and oversized content', async () => {
  const fetcher = async (url, options) => { assert.equal(url, CONFIG_URL); assert.equal(options.redirect, 'error'); return new Response(JSON.stringify({ schema: 1, url: current })); };
  assert.equal((await resolveConfig(fetcher)).url, current);
  assert.equal(await resolveConfig(async () => new Response('not JSON')), null);
  assert.equal(await resolveConfig(async () => new Response('x'.repeat(20_000))), null);
  assert.equal(await resolveConfig(async () => new Response('{}', { status: 404 })), null);
});
test('probeSiteReachability rejects redirects/4xx and falls back to offline cache on 5xx/network error', async () => {
  assert.deepEqual(await probeSiteReachability(async () => new Response('ok', { status: 200 }), current), { action: 'allow', status: 200 });
  assert.deepEqual(await probeSiteReachability(async () => ({ status: 302, type: 'opaqueredirect', ok: false }), current), { action: 'reject', status: 302 });
  assert.deepEqual(await probeSiteReachability(async () => new Response('missing', { status: 404 }), current), { action: 'reject', status: 404 });
  assert.deepEqual(await probeSiteReachability(async () => new Response('down', { status: 503 }), current), { action: 'try_offline', status: 503 });
  assert.deepEqual(await probeSiteReachability(async () => { throw new Error('offline'); }, current), { action: 'try_offline' });
});
