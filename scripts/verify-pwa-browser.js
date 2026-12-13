import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import { extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { PNG } from 'pngjs';
import { browserEngines, launchBrowser, selectAppPanel, selectCastingMode } from './browser-test-launch.js';
import { writePwaBuild } from './pwa-build.js';

const output = 'test-results/pwa';
const staging = await fs.mkdtemp(join(tmpdir(), 'liuyao-pwa-browser-'));
const freshAsset = '/assets/update-check-a949f82a.js';
const media = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json'};
const castLog = 'liuyao_cast_log';
const share = '?c=897998&t=' + Date.parse('2026-10-01T00:17:00+08:00').toString(36) + '.480';
const release = body => /<meta name="liuyao-build" content="([a-f0-9]{64})">/.exec(body)[1];
const versionOn = page => page.locator('meta[name=liuyao-build]').getAttribute('content');
const button = (page, id) => page.locator('#' + id);
const expectText = (page, id, value) => button(page, id).filter({hasText: value}).waitFor();

async function serveReleases(verify) {
  const oldRoot = 'dist';
  const nextRoot = join(staging, 'next');
  await fs.cp(oldRoot, nextRoot, {recursive: true});
  const htmlPath = join(nextRoot, 'index.html');
  const oldHtml = await fs.readFile(htmlPath, 'utf8');
  await fs.writeFile(htmlPath, oldHtml.replace('</head>', `<script defer src=".${freshAsset}"></script></head>`));
  await fs.writeFile(join(nextRoot, freshAsset.slice(1)), 'window.__pwaFixtureUpdated = true;');
  writePwaBuild(nextRoot);
  const versions = {first: release(oldHtml), next: release(await fs.readFile(htmlPath, 'utf8'))};
  const modes = {next: false, down: false, broken: null};
  const requests = [];
  const origin = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    requests.push({path: url.pathname, search: url.search, method: req.method});
    if (modes.down) { res.destroy(); return; }
    if (url.pathname === modes.broken) { res.writeHead(404).end(); return; }
    if (url.searchParams.has('slow')) {
      const timer = setTimeout(() => res.writeHead(504).end(), 15_000);
      res.once('close', () => clearTimeout(timer));
      return;
    }
    if (url.pathname === '/local-api/v1/models') {
      res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({data: [{id: 'pwa-test-model'}]}));
      return;
    }
    if (url.pathname === '/local-api/v1/chat/completions' && req.method === 'POST') {
      req.resume();
      res.writeHead(200, {'Content-Type': 'text/event-stream'});
      res.write('data: {"choices":[{"delta":{"content":"离线恢复后收到流式首段。"}}]}\n\n');
      setTimeout(() => res.end('data: {"choices":[{"delta":{"content":"流式尾段。"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'), 30);
      return;
    }
    const assetPath = url.pathname.replace(/^\/scoped\//, '/');
    const path = assetPath === '/' ? 'index.html' : assetPath.slice(1);
    try {
      const file = await fs.readFile(join(modes.next ? nextRoot : oldRoot, path));
      res.writeHead(200, {'Cache-Control': 'no-store', 'Content-Type': media[extname(path)] || 'application/octet-stream'});
      // Model Cloudflare modifying the transport HTML while keeping the build marker.
      res.end(path === 'index.html' ? Buffer.concat([file, Buffer.from('<!-- hosting layer marker -->')]) : file);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${origin.address().port}/`;
  try { await verify({address, versions, modes, requests}); }
  finally { await new Promise(resolve => origin.close(resolve)); }
}

async function installed(browser, address, {width = 390, theme = 'dark'} = {}) {
  const context = await browser.newContext({serviceWorkers: 'allow', reducedMotion: 'reduce', viewport: {width, height: 850}});
  await context.addInitScript(theme => {
    localStorage.setItem('liuyao_onboarded', '1');
    if (!localStorage.getItem('liuyao_theme')) localStorage.setItem('liuyao_theme', theme);
    Object.defineProperty(navigator, 'clipboard', {value: {writeText: async text => { window.pwaCopied = text; }}});
  }, theme);
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(address);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert(await button(page, 'pwaUpdate').isHidden(), 'first installation must not show the update notice');
  return {context, page};
}

async function goOffline(engine, context, modes) {
  // Playwright WebKit 1.63 intercepts navigation before the SW gets a chance
  // even for a literal response (microsoft/playwright#42775). Break the actual socket there.
  if (engine === 'webkit') modes.down = true;
  else await context.setOffline(true);
}

async function goOnline(context, modes) {
  modes.down = false;
  await context.setOffline(false);
}

async function offlineFlow(browser, engine, fixture) {
  const {address, modes, requests, versions} = fixture;
  const {context, page} = await installed(browser, address);
  const errors = [], api = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (!request.url().startsWith(address) && !request.url().startsWith('blob:') || request.url().includes('/local-api/')) api.push(request.url());
  });
  try {
    await button(page, 'themeToggle').click();
    assert.equal((await page.locator('meta[name=theme-color]').getAttribute('content')).toLowerCase(), '#f2f1ec');
    await button(page, 'themeToggle').click();
    assert.equal((await page.locator('meta[name=theme-color]').getAttribute('content')).toLowerCase(), '#111211');
    const served = await page.goto(address + share);
    assert.equal(served.status(), 200);
    assert(requests.some(request => request.search === share), 'online navigation visits origin with the original query');

    const timeout = await page.goto(address + share + '&slow=true');
    assert(timeout.fromServiceWorker());
    assert.equal(await versionOn(page), versions.first);
    assert.equal(new URL(page.url()).searchParams.get('c'), '897998');

    await goOffline(engine, context, modes);
    assert((await page.goto(address)).fromServiceWorker());
    const offlinePlate = await page.goto(address + share);
    assert(offlinePlate.fromServiceWorker());
    await expectText(page, 'localReading', '负担过重');
    await page.locator('.local-reading details:last-child summary').click();
    assert(await page.locator('.plain-terms').isVisible());
    await expectText(page, 'castDiagram', '泽风大过');
    assert.equal(new URL(page.url()).search, share);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), castLog), null);

    await button(page, 'newCastBtn').click();
    await selectCastingMode(page, 'quick');
    await button(page, 'castBtn').click();
    await page.locator('#coinLog').filter({hasText:'上爻'}).waitFor({state:'attached'});
    assert(await page.locator('#localReading').isVisible());
    await page.locator('[data-plate-view=pro]').click();
    await expectText(page, 'coinLog', '上爻');
    assert.equal(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).length, castLog), 1);
    await page.screenshot({path: `${output}/${engine}-390-dark-offline-cast.png`});

    await button(page, 'newCastBtn').click();
    await selectCastingMode(page, 'manual');
    for (const [index, value] of [8, 9, 7, 9, 9, 8].entries()) await button(page, `manualLine${index}`).selectOption(String(value));
    await button(page, 'manualCastBtn').click();
    await expectText(page, 'castDiagram', '泽风大过');
    await button(page, 'copyPlateTextBtn').click();
    assert.match(await page.evaluate(() => window.pwaCopied), /泽风大过/);
    await button(page, 'openPlateImageBtn').click();
    await button(page, 'downloadPlateImageBtn').waitFor();
    const src = await button(page, 'plateImagePreview').getAttribute('src');
    assert.equal(PNG.sync.read(Buffer.from(src.split(',')[1], 'base64')).width, 1120);
    await page.screenshot({path: `${output}/${engine}-390-dark-offline-image.png`});
    await button(page, 'closePlateImageBtn').click();

    await selectAppPanel(page, 'basics');
    await page.locator('#basics .disclosure-trigger').first().click();
    await selectAppPanel(page, 'guide');
    await page.locator('#guide .disclosure-trigger').first().click();
    await selectAppPanel(page, 'ai');
    await button(page, 'questionInput').fill('离线时可以如何整理这个计划？');
    await button(page, 'promptBtn').click();
    await button(page, 'readingPrompt').waitFor();
    assert.match(await button(page, 'readingPrompt').inputValue(), /离线时可以如何整理这个计划/);
    const beforeAi = await page.evaluate(key => localStorage.getItem(key), castLog);

    await button(page, 'openJournalBtn').click();
    await expectText(page, 'historyList', '离线时可以如何整理这个计划');
    await page.locator('#journalBackupBtn').click();
    const download = page.waitForEvent('download');
    await button(page, 'exportJournalBackupBtn').click();
    const exported = await fs.readFile(await (await download).path());
    await button(page, 'clearHistoryBtn').click();
    await button(page, 'confirmOkBtn').click();
    await button(page, 'journalBackBtn').click();
    await button(page, 'historyEmpty').waitFor();
    await button(page, 'journalBackupBtn').click();
    await button(page, 'journalBackupFile').setInputFiles({name: 'offline.json', mimeType: 'application/json', buffer: exported});
    await button(page, 'confirmJournalBackupBtn').click();
    await expectText(page, 'journalBackupStatus', '已合并');
    await button(page, 'journalBackBtn').click();
    await expectText(page, 'historyList', '离线时可以如何整理这个计划');
    await button(page, 'closeJournalBtn').click();

    // Now test the transport-independent offline UI flag in both engines.
    await context.setOffline(true);
    await page.waitForFunction(() => navigator.onLine === false);
    await button(page, 'interpretBtn').click();
    await expectText(page, 'aiStatus', '当前离线');
    await page.screenshot({path: `${output}/${engine}-390-dark-offline-ai.png`});
    await button(page, 'bgSwitch').click();
    await button(page, 'backgroundSearchBtn').click();
    await expectText(page, 'backgroundStatus', '当前离线');
    await button(page, 'openSettingsBtn').click();
    await button(page, 'testProviderBtn').click();
    await expectText(page, 'providerFeedback', '当前离线');
    assert.equal(await page.evaluate(key => localStorage.getItem(key), castLog), beforeAi);
    assert.deepEqual(api, [], 'no external or model request in offline workflows');

    await goOnline(context, modes);
    await page.locator('#providerTabs [data-value=custom]').click();
    await button(page, 'providerBaseUrl').fill(address + 'local-api/v1');
    await button(page, 'providerModel').fill('pwa-test-model');
    await button(page, 'testProviderBtn').click();
    await expectText(page, 'providerFeedback', '模型列表可访问');
    await button(page, 'saveProviderBtn').click();
    await expectText(page, 'providerFeedback', '接口已保存');
    await button(page, 'closeSettingsBtn').click();
    await button(page, 'interpretBtn').click();
    await expectText(page, 'readingTurns', '流式尾段');
    assert(requests.some(request => request.path.endsWith('/models') && request.method === 'GET'));
    assert(requests.some(request => request.path.endsWith('/chat/completions') && request.method === 'POST'));
    assert(await page.evaluate(async () => (await caches.keys()).length === 1 &&
      !(await (await caches.open((await caches.keys())[0])).keys()).some(request => request.url.includes('/local-api/'))));
    assert.deepEqual(errors, []);
  } finally {
    await goOnline(context, modes);
    await context.close();
  }
}

async function installUpdate(page) {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    const result = new Promise(resolve => registration.addEventListener('updatefound', () => {
      const next = registration.installing;
      next.addEventListener('statechange', () => {
        if (['installed', 'redundant'].includes(next.state)) resolve(next.state);
      });
    }, {once: true}));
    await registration.update();
    return Promise.race([result, new Promise((_, reject) => setTimeout(() => reject(Error('No candidate finished installing')), 15_000))]);
  });
}

async function updateFlow(browser, engine, {address, modes, versions}) {
  const {context, page} = await installed(browser, address, {width: 320, theme: 'light'});
  const owned = page => page.evaluate(async () => (await caches.keys()).filter(key => key.startsWith('liuyao-pwa:')));
  try {
    await page.evaluate(() => caches.open('unrelated-cache'));
    const peer = await context.newPage();
    await peer.goto(address);
    await page.locator('#castQuestionInput').fill('等待更新时保留的草稿');
    await selectCastingMode(page, 'step');
    await button(page, 'castBtn').click();
    await page.locator('.physics-inline .physics-throw').waitFor();

    modes.next = true;
    modes.broken = freshAsset;
    assert.equal(await installUpdate(page), 'redundant');
    assert((await owned(page)).every(key => key.endsWith(versions.first)));
    assert(await button(page, 'pwaUpdate').isHidden());

    modes.broken = null;
    assert.equal(await installUpdate(page), 'installed');
    await expectText(page, 'pwaUpdateMessage', '新版已就绪');
    assert.equal(await versionOn(page), versions.first);
    assert.equal(await button(page, 'castQuestionInput').inputValue(), '等待更新时保留的草稿');
    assert(await page.locator('.physics-inline .physics-throw').isVisible());
    await button(page, 'pwaRefreshBtn').click();
    await expectText(page, 'pwaUpdateMessage', '请完成当前操作');
    assert(await page.locator('.physics-inline .physics-throw').isVisible());
    await page.locator('.physics-inline .physics-close').click();
    await page.locator('.physics-inline').waitFor({state: 'hidden'});

    await peer.goto(address);
    assert.equal(await versionOn(peer), versions.next);
    assert(await peer.evaluate(() => window.__pwaFixtureUpdated === true));
    await goOffline(engine, context, modes);
    await peer.goto(address + share);
    assert.equal(await versionOn(peer), versions.first);
    await expectText(peer, 'castDiagram', '泽风大过');
    await goOnline(context, modes);

    await button(page, 'pwaRefreshBtn').click();
    await button(page, 'confirmCancelBtn').click();
    assert.equal(await button(page, 'castQuestionInput').inputValue(), '等待更新时保留的草稿');
    await button(page, 'pwaRefreshBtn').click();
    await button(page, 'confirmOkBtn').click();
    await expectText(page, 'pwaUpdateMessage', '另一个页面仍在使用');
    await peer.close();
    await page.locator('#pwaUpdate').scrollIntoViewIfNeeded();
    await page.screenshot({path: `${output}/${engine}-320-light-update.png`});
    await button(page, 'pwaRefreshBtn').click();
    const refreshed = page.waitForEvent('framenavigated', frame => frame === page.mainFrame());
    await button(page, 'confirmOkBtn').click();
    await refreshed;
    await page.waitForFunction(() => window.__pwaFixtureUpdated === true);
    assert.equal(await versionOn(page), versions.next);
    const remaining = await owned(page);
    assert.equal(remaining.length, 1);
    assert(remaining[0].endsWith(versions.next));
    assert((await page.evaluate(() => caches.keys())).includes('unrelated-cache'));
    assert(await button(page, 'pwaUpdate').isHidden());
  } finally {
    await goOnline(context, modes);
    await context.close();
    modes.next = false;
  }
}

async function naturalUpdate(browser, {address, modes, versions}) {
  const {context, page} = await installed(browser, address, {width: 1440, theme: 'light'});
  try {
    modes.next = true;
    assert.equal(await installUpdate(page), 'installed');
    await expectText(page, 'pwaUpdateMessage', '新版已就绪');
    await page.screenshot({path: `${output}/desktop-update.png`});
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto(address);
    await reopened.waitForFunction(async version => (await caches.keys()).length === 1 &&
      (await caches.keys())[0].endsWith(version), versions.next);
    assert.equal(await versionOn(reopened), versions.next);
    assert(await button(reopened, 'pwaUpdate').isHidden());
  } finally { await context.close(); modes.next = false; }
}

async function scopedOffline(browser, engine, {address, modes, versions}) {
  const scope = address + 'scoped/';
  const {context, page} = await installed(browser, scope);
  try {
    await goOffline(engine, context, modes);
    assert((await page.goto(scope + share)).fromServiceWorker());
    assert.equal(await versionOn(page), versions.first);
    await expectText(page, 'castDiagram', '泽风大过');
    assert.equal(page.url(), scope + share);
    assert((await page.evaluate(() => caches.keys())).some(name => name.includes('/scoped/:')));
  } finally { await goOnline(context, modes); await context.close(); }
}

try {
  await fs.mkdir(output, {recursive: true});
  await serveReleases(async fixture => {
    for (const engine of browserEngines()) {
      const browser = await launchBrowser(engine, fixture.address);
      try {
        await offlineFlow(browser, engine, fixture);
        await updateFlow(browser, engine, fixture);
        await naturalUpdate(browser, fixture);
        await scopedOffline(browser, engine, fixture);
        console.log(`${engine}: offline app, API bypass, failed install, explicit update and reopen passed`);
      } finally { await browser.close(); }
    }
  });
} finally { await fs.rm(staging, {recursive: true, force: true}); }
