// Public screenshots from a production build and isolated browser contexts.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { launchBrowser, selectCastingMode } from './browser-test-launch.js';

const server = await preview({ preview: { host: '127.0.0.1', port: 4391, strictPort: true } });
const url = server.resolvedUrls.local[0];
const origin = new URL(url).origin;
const images = 'docs/images';
const question = '下个月的学习计划应该如何安排？';
const lines = [6, 9, 8, 7, 8, 6];
const shared = new URL(url);
shared.searchParams.set('c', lines.join(''));
shared.searchParams.set('t', new Date('2026-12-02T09:00:00+08:00').getTime().toString(36) + '.480');
const errors = [], externalRequests = [], browsers = [], screenshots = [];
fs.mkdirSync(images, { recursive: true });

async function newPage(engine, options) {
  const browser = await launchBrowser(engine);
  browsers.push(browser);
  const context = await browser.newContext({ timezoneId: 'Asia/Shanghai', reducedMotion: 'reduce', ...options });
  await context.route('**/*', route => {
    const target = new URL(route.request().url());
    if (target.origin === origin) return route.continue();
    externalRequests.push(target.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('liuyao_onboarded', '1'));
  return page;
}

async function capture(page, name, { keepScroll = false, region } = {}) {
  await page.mouse.move(1, 1);
  await page.evaluate(keepScroll => {
    document.activeElement?.blur();
    if (!keepScroll) window.scrollTo({ top: 0, behavior: 'instant' });
  }, keepScroll);
  await page.evaluate(() => document.fonts.ready);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name);
  const target = region ? page.locator(region) : page;
  await target.screenshot({ path: images + '/' + name + '.png', animations: 'disabled', caret: 'hide' });
  screenshots.push(name);
}

async function importSampleReading(page) {
  await page.locator('#readModeTabs [data-value=structured]').click();
  await page.locator('#promptBtn').click();
  const prompt = await page.locator('#readingPrompt').inputValue();
  const request = JSON.parse(prompt.split('【卦盘、问题与历史数据】\n')[1].split('\n\n请返回完整')[0]);
  const sample = {
    schema_version: 'structured-selection-2',
    context_id: request.context_id,
    answer: '适合先把学习目标缩成一周能完成的小任务。给每次学习留出复盘时间，第一周结束后再根据实际进展调整。',
    direction: 'favorable',
    main_choice: { basis_id: 'l6', reason: '用上爻动变观察计划的后续调整。' },
    factors: [{ basis_ids: ['l6'], assessment: 'conditional', interpretation: '上爻发生变化，可作为计划末段预留调整空间的参考。' }],
    background_usage: [],
    timing_candidates: [],
    uncertainties: ['实际进度取决于每周可投入的时间。'],
  };
  await page.locator('#readingPaste').fill(JSON.stringify(sample));
  await page.locator('#readingComplete').check();
  await page.locator('#readingImport').click();
  await page.locator('.reading-analysis > summary').click();
  const reference = page.locator('.reading-line-chip[data-line="6"]');
  await reference.click();
  assert.equal(await reference.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.workbench-plate tbody > tr.is-linked-highlight').count(), 1);
  assert.equal(await page.locator('#castDiagram .gd-line.is-linked-highlight').count(), 2);
}

try {
  const desktop = await newPage('chromium', { viewport: { width: 1440, height: 1000 }, colorScheme: 'light' });
  await desktop.goto(url);
  await desktop.locator('#castBtn').waitFor();
  await capture(desktop, 'desktop-casting');
  await desktop.locator('#castModeTile').click();
  const modes = desktop.locator('#castModeToggle .mode-btn');
  assert.equal(await modes.count(), 4);
  await modes.last().waitFor();
  await capture(desktop, 'casting-modes');
  await desktop.locator('#castModeTile').click();
  await desktop.locator('#paletteBtn').click();
  await desktop.locator('#palettePopover.open').waitFor();
  assert.equal(await desktop.locator('#palettePopover [data-accent-choice]').count(), 5);
  await capture(desktop, 'theme-palette');
  await desktop.keyboard.press('Escape');

  await desktop.locator('#castQuestionInput').fill(question);
  await selectCastingMode(desktop, 'step');
  await desktop.locator('#castBtn').click();
  await desktop.locator('.physics-results .is-done').first().waitFor({ timeout: 90_000 });
  assert.equal(await desktop.locator('.physics-results .is-done').count(), 1);
  await capture(desktop, 'physical-casting', { region: '.physics-inline' });

  await desktop.goto(url);
  await desktop.locator('#castQuestionInput').fill(question);
  await selectCastingMode(desktop, 'manual');
  for (const [index, value] of lines.entries()) {
    await desktop.locator('#manualLine' + index).selectOption(String(value));
  }
  await desktop.locator('#manualCastBtn').click();
  await desktop.locator('#castWorkbench #plateWrap table').waitFor();
  await importSampleReading(desktop);
  await desktop.locator('#toastWrap .toast.show').waitFor({ state: 'hidden' });
  await capture(desktop, 'ai-reading', { keepScroll: true });
  await desktop.locator('#openSettingsBtn').click();
  await desktop.locator('#providerTabs [data-value=openrouter]').click();
  await desktop.locator('#providerBaseUrl').waitFor();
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
  await mobile.goto(shared.href);
  assert(await mobile.locator('#copyPlateShareBtn').isEnabled());
  await capture(mobile, 'cast-sharing', { region: '#castSummary' });
  await mobile.locator('#tabbtn-ai').click();
  await mobile.locator('#questionInput').fill(question);
  await mobile.locator('#readModeTabs [data-value=structured]').click();
  await capture(mobile, 'mobile-dark');
  await mobile.locator('#openSettingsBtn').click();
  await mobile.locator('#providerTabs').waitFor();
  await capture(mobile, 'mobile-settings');
  await mobile.locator('#closeSettingsBtn').click();
  await mobile.locator('#aiSettings').waitFor({ state: 'hidden' });
  await mobile.locator('#openJournalBtn').click();
  await mobile.locator('#historyList .history-item').first().waitFor();
  await capture(mobile, 'mobile-journal');

  assert.deepEqual(externalRequests, []);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ screenshots, modelCalls: 0, source: 'local production build' }));
} finally {
  await Promise.all(browsers.map(browser => browser.close()));
  await new Promise(resolve => server.httpServer.close(resolve));
}
