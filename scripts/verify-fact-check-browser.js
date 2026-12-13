import assert from 'node:assert/strict';
import fs from 'node:fs';
import { preview } from 'vite';
import { browserEngines, launchBrowser, selectCastingMode } from './browser-test-launch.js';
const target = process.argv[2];
const server = target ? null : await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: true } });
const url = target || server.resolvedUrls.local[0];
const report = [];
fs.mkdirSync('test-results/fact-check', { recursive: true });

async function verifyPlate(browser, engine, width, theme) {
  const context = await browser.newContext({
    viewport: { width, height: 900 }, colorScheme: theme, timezoneId: 'Asia/Shanghai',
    serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage(), errors = [], requests = [];
    const calendar = page.locator('#castSummary .plate-calendar');
    const calendarToggle = calendar.locator('summary');
    const terms = page.locator('#plateWrap .term-guide details');
    const relation = page.locator('.term-cast-relation');
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('https://api.deepseek.com/**', route => { requests.push(route.request().url()); return route.abort(); });
    await page.addInitScript(() => localStorage.setItem('liuyao_onboarded', '1'));
    await page.goto(url);
    await selectCastingMode(page, 'manual');
    assert(await calendar.isHidden());
    await page.locator('#manualCastBtn').click();
    assert.match(await page.locator('#manualCastStatus').textContent(), /请补选/);
    assert(await calendar.isHidden());
    assert(await fits());
    for (let i = 0; i < 6; i++) await page.locator(`#manualLine${i}`).selectOption('8');
    await page.locator('#manualCastBtn').click();
    await page.locator('[data-plate-view=pro]').click();
    await calendarToggle.waitFor();
    assert(await calendar.locator('.plate-calendar-content').isHidden());
    assert.equal(await page.locator('#plateWrap .plate-calendar, #factCheckPanel').count(), 0);
    assert(await calendar.evaluate(element => element.previousElementSibling.id === 'castCalendarSummary'));
    assert(await fits());
    await calendarToggle.press('Enter');
    await calendar.locator('.plate-calendar-content').waitFor();
    assert.match(await calendar.locator('[data-plate-detail=dateText]').textContent(), /^公历：\d{4}年\d{1,2}月\d{1,2}日/);
    assert.match(await calendar.locator('[data-plate-detail=palaceText]').textContent(), /坤宫/);
    assert.match(await calendar.locator('[data-plate-detail=lowerUpperText]').textContent(), /下卦.*上卦/);
    assert(await calendarToggle.locator('.acc-plus').evaluate(node => getComputedStyle(node).transform !== 'none'));
    assert(await calendar.evaluate(element => element.getBoundingClientRect().bottom <=
      document.getElementById('plateWrap').getBoundingClientRect().top));
    await terms.first().locator('summary').click();
    await relation.waitFor();
    const firstRelation = await relation.textContent();
    assert.match(firstRelation, /世爻在第6爻.*应爻在第3爻/);
    assert(await fits());
    await page.locator('#castSummary').screenshot({ path: `test-results/fact-check/${engine}-${width}-${theme}-calendar.png` });
    await page.locator('#plateWrap .term-guide').screenshot({ path: `test-results/fact-check/${engine}-${width}-${theme}-relation.png` });
    await page.locator('#manualLine0').selectOption('7');
    assert(await calendar.isHidden(), 'old details must disappear during new preview');
    assert.equal(await relation.count(), 0);
    await page.locator('#manualCastBtn').click();
    assert.equal(await calendar.getAttribute('open'), null);
    assert(await relation.isHidden());
    await terms.first().locator('summary').press('Enter');
    await relation.waitFor();
    assert.notEqual(await relation.textContent(), firstRelation);
    await page.locator('#gotoAiTabBtn').click();
    assert(await page.locator('#questionInput').isVisible());
    const shared = new URL(url);
    shared.search = `?c=698786&t=${(1760000000000).toString(36)}.480`;
    await page.goto(shared.href);
    await calendarToggle.press('Enter');
    assert.match(await calendar.locator('[data-plate-detail=dateText]').textContent(), /^公历：2025年10月9日/);
    await terms.first().locator('summary').press('Enter');
    await relation.waitFor();
    assert(await fits());
    assert.deepEqual(errors, []); assert.deepEqual(requests, []);
    return { engine, width, theme, calendar: 'passed', relation: 'passed', castReplacement: 'passed', apiRequests: 0 };
  } finally { await context.close(); }
}

try {
  for (const engine of browserEngines(['chromium'])) {
    const browser = await launchBrowser(engine, target);
    try {
      for (const theme of ['light', 'dark']) {
        report.push(...await Promise.all([1440, 390, 320].map(width => verifyPlate(browser, engine, width, theme))));
      }
    } finally { await browser.close(); }
  }
} finally {
  if (server) await new Promise(resolve => server.httpServer.close(resolve));
}
fs.writeFileSync(`test-results/fact-check/${target ? new URL(target).hostname : 'local'}-report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
