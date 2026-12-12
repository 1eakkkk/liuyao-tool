import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {browserEngines,launchBrowser,openAppHelp} from './browser-test-launch.js';
import { checkReleaseArtifacts } from './check-release-artifacts.js';

const base = new URL(process.argv[2]);
assert(base.protocol === 'https:', 'Release verification requires HTTPS');
const manifest = checkReleaseArtifacts();
const buildMarker = fs.readFileSync('dist/index.html', 'utf8').match(/<meta name="liuyao-build" content="[a-f0-9]{64}">/)?.[0];
assert(buildMarker, 'Build the version to verify through release:check first');
for (const asset of manifest.artifacts) {
  if (asset.path === '_headers') continue; // Cloudflare consumes this configuration file.
  const response = await fetch(new URL(asset.path === 'index.html' ? './' : asset.path, base), { signal: AbortSignal.timeout(30000) });
  assert.equal(response.status, 200, asset.path);
  const bytes = Buffer.from(await response.arrayBuffer());
  // Cloudflare can append analytics to HTML after the build has been deployed.
  if (asset.path === 'index.html') assert(bytes.includes(buildMarker), 'Production HTML has a different build marker');
  else assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256, `Release asset differs: ${asset.path}`);
  if (asset.path === 'sw.js') {
    assert.match(response.headers.get('content-type') ?? '', /javascript/);
    assert.match(response.headers.get('cache-control') ?? '', /no-cache|must-revalidate/);
  }
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
}
const [engine]=browserEngines(['chromium']);
const browser = await launchBrowser(engine,base.href);
const results = [];
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'Asia/Shanghai' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (!(await page.locator('#onboardCloseBtn').isVisible())) await openAppHelp(page);
    await page.locator('#onboardCloseBtn').click();
    await page.locator('[data-tab="caster"]').click();
    await page.locator('[data-mode="manual"]').click();
    for (const [i, sum] of [7, 8, 9, 7, 6, 8].entries()) await page.locator(`#manualLine${i}`).selectOption(String(sum));
    await page.locator('#manualCastBtn').click();
    await page.locator('#plateWrap table').waitFor({ state: 'attached' });
    assert((await page.locator('#plateWrap table').textContent()).length > 20);
    await page.locator('[data-tab="ai"]').click();
    await page.locator('#questionInput').fill('发布验证：当前计划应如何安排？');
    await page.locator('#readingMode').selectOption('legacy'); await page.locator('#promptBtn').click();
    assert((await page.locator('#promptOutputText').inputValue()).length > 100);
    assert.deepEqual(errors, []);
    results.push({ width, manualCast: 'passed', promptExport: 'passed', pageErrors: errors });
    await context.close();
  }
} finally { await browser.close(); }
const report = { url: base.href, checkedAt: new Date().toISOString(), shell: 'build-marker-match', assets: 'sha256-match', headers: 'passed', realApi: 'not-tested', results };
fs.writeFileSync(`test-results/release-url-${base.hostname}.json`, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
