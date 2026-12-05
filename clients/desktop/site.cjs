const CONFIG_URL = 'https://raw.githubusercontent.com/1eakkkk/liuyao-tool/main/clients/site.json';
const RELEASE_URL = 'https://github.com/1eakkkk/liuyao-tool/releases';
const MAX_CONFIG_BYTES = 16_384;

function safeUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.hash || url.search) return null;
    return url.href;
  } catch { return null; }
}

function parseSite(value) {
  if (!value || value.schema !== 1) return null;
  const url = safeUrl(value.url);
  if (!url) return null;
  const fallbackUrl = value.fallbackUrl == null ? null : safeUrl(value.fallbackUrl);
  if (value.fallbackUrl != null && !fallbackUrl) return null;
  return { schema: 1, url, fallbackUrl: fallbackUrl === url ? null : fallbackUrl };
}

function candidates(manual, config) {
  return [...new Set([safeUrl(manual), config?.url, config?.fallbackUrl].filter(Boolean))];
}

function sameOrigin(a, b) {
  try { return new URL(a).origin === new URL(b).origin && new URL(a).protocol === 'https:'; }
  catch { return false; }
}

async function resolveConfig(fetcher, signal) {
  try {
    const response = await fetcher(CONFIG_URL, { signal, redirect: 'error', cache: 'no-store' });
    if (!response.ok) return null;
    const reader = response.body.getReader();
    let size = 0;
    const buffers = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_CONFIG_BYTES) { await reader.cancel(); return null; }
      buffers.push(Buffer.from(value));
    }
    return parseSite(JSON.parse(Buffer.concat(buffers).toString('utf8')));
  } catch { return null; }
}

async function probeSiteReachability(fetcher, url, signal) {
  let response;
  try {
    response = await fetcher(url, { method: 'GET', redirect: 'manual', signal, cache: 'no-store' });
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 500)) {
      if (response.body) await response.body.cancel().catch(() => {});
      return { action: 'reject', status: response.status };
    }
    if (response.ok) {
      if (response.body) await response.body.cancel().catch(() => {});
      return { action: 'allow', status: response.status };
    }
    if (response.body) await response.body.cancel().catch(() => {});
    return { action: 'try_offline', status: response.status };
  } catch {
    return { action: 'try_offline' };
  }
}

module.exports = { CONFIG_URL, RELEASE_URL, safeUrl, parseSite, candidates, sameOrigin, resolveConfig, probeSiteReachability };
