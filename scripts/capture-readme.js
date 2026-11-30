// Public screenshots from a production build and isolated browser contexts.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { launchBrowser } from './browser-test-launch.js';

const server = await preview({ preview: { host: '127.0.0.1', port: 4391, strictPort: true } });
const url = server.resolvedUrls.local[0];
const origin = new URL(url).origin;
const images = 'docs/images';
const errors = [], externalRequests = [], browsers = [];
let screenshots = 0;
fs.mkdirSync(images, { recursive: true });

async function newPage(engine, options) {
  const browser = await launchBrowser(engine);
  browsers.push(browser);
  const context = await browser.newContext({ timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce', ...options });
  await context.route('**/*', route => {
    const request = route.request();
    const target = new URL(request.url());
    if (target.origin === origin) return route.continue();
    externalRequests.push(target.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  return page;
}

async function capture(page, name, fullPage = false) {
  await page.mouse.move(1, 1);
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name);
  await page.screenshot({ path: `${images}/${name}.png`, animations: 'disabled', fullPage });
  screenshots++;
}

try {
  const desktop = await newPage('chromium', { viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  await desktop.goto(url);
  await desktop.locator('#tabbtn-caster').waitFor();
  await desktop.evaluate(() => document.fonts.ready);
  await capture(desktop, 'desktop-casting');

  await desktop.locator('#castQuestionInput').fill('下个月的学习计划应该如何安排？');
  await desktop.locator('#castPace').selectOption('all');
  await desktop.locator('#castBtn').click();
  await desktop.locator('.physics-results .is-done').first().waitFor({ timeout: 90_000 });
  await capture(desktop, 'physical-casting');
  await desktop.locator('.physics-inline.is-complete').waitFor({ timeout: 180_000 });
  assert.equal(await desktop.locator('.physics-review').evaluate(details => details.open), false);
  assert(await desktop.locator('#copyPlateShareBtn').isEnabled());
  await capture(desktop, 'cast-sharing', true);

  await desktop.locator('#gotoAiTabBtn').click();
  await desktop.locator('#readingMode').selectOption('structured');
  await capture(desktop, 'ai-reading');
  await desktop.locator('#toggleSettingsBtn').click();
  await desktop.locator('#aiProviderSelect').selectOption('openrouter');
  await capture(desktop, 'ai-settings');

  const mobile = await newPage('webkit', {
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark',
  });
  await mobile.addInitScript(() => {
    localStorage.setItem('liuyao_interpret_history', JSON.stringify([
      { id: 'readme-study', ts: Date.now(), type: 'prompt', question: '下个月的学习计划应该如何安排？' },
      { id: 'readme-project', ts: Date.now() - 86_400_000, type: 'prompt', question: '这个小项目先从哪里着手？' },
    ]));
  });
  await mobile.goto(url);
  await mobile.locator('#tabbtn-ai').click();
  await mobile.locator('#questionInput').fill('下个月的学习计划应该如何安排？');
  await mobile.locator('#readingMode').selectOption('structured');
  await capture(mobile, 'mobile-dark');
  await mobile.locator('#openJournalBtn').click();
  await mobile.locator('#historyList .history-item').first().waitFor();
  await capture(mobile, 'mobile-journal');

  assert.deepEqual(externalRequests, []);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ screenshots, model_calls: 0, page_errors: errors, source: 'local production build' }));
} finally {
  await Promise.all(browsers.map(browser => browser.close()));
  await new Promise(resolve => server.httpServer.close(resolve));
}
