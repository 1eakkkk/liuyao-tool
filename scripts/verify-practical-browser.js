import fs from 'node:fs';
import assert from 'node:assert/strict';
import {selectTheme, browserEngines, launchBrowser, selectCastingMode} from './browser-test-launch.js';

const target = process.argv[2] || 'http://127.0.0.1:4338/';
const engine = process.env.BROWSER_ENGINE || 'chromium';
const browser = await launchBrowser(engine, target);
const report = [];
fs.mkdirSync('test-results/experience', {recursive: true});

const streamReply = text => [
  {choices: [{delta: {reasoning_content: '先看世应生克与动爻。'}}]},
  {choices: [{delta: {content: text}}]},
  {choices: [{delta: {}, finish_reason: 'stop'}], usage: {prompt_tokens: 30, completion_tokens: 40, total_tokens: 70}},
].map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';

const goodExternalReply = '【倾向：偏有利】\n象意上更适合继续小步推进，第 1 爻与世爻相应。建议先完成一项小目标，再根据实际反馈调整。';
const conflictApiReply = '第 1 爻为动爻。先做一个小工具，再根据使用反馈选择方向。';

try {
  for (const [index, width] of [1280, 390, 320].entries()) {
    const context = await browser.newContext({viewport: {width, height: 950}, serviceWorkers: 'block'});
    const page = await context.newPage(), errors = [], calls = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem('liuyao_deepseek_api_key', 'TEST_ONLY'));
    await page.route('https://api.deepseek.com/**', async route => {
      const b = route.request().postDataJSON();
      calls.push(b);
      assert.equal(b.stream, true);
      assert.equal(b.thinking?.type, 'enabled');
      const replyText = calls.length === 2 ? conflictApiReply : goodExternalReply;
      await route.fulfill({contentType: 'text/event-stream', body: streamReply(replyText)});
    });

    await page.goto(target);
    assert(await page.locator('#castNext').isHidden());
    await selectCastingMode(page, 'manual');
    for (let n = 0; n < 6; n++) await page.locator(`#manualLine${n}`).selectOption('8');
    await page.locator('#manualCastBtn').click();
    await page.locator('[data-plate-view=pro]').click();
    const plateText = await page.locator('#plateWrap').textContent();
    assert(await page.locator('#castSummary').isVisible());
    assert.equal(await page.locator('.plate-calendar').evaluate(n => n.open), false);

    await page.locator('#gotoAiTabBtn').click();
    assert(await page.locator('#currentCastStatus').isVisible());
    const primaryName = await page.locator('#castDiagram .gua-diagram-label b').textContent();
    assert.equal(await page.locator('#currentCastSummary').textContent(), `本卦 ${primaryName}`);
    assert(await page.locator('#questionInput').evaluate(n => n === document.activeElement));
    await page.locator('#viewCurrentCastBtn').click();
    assert.equal(await page.locator('#plateWrap').textContent(), plateText);
    await page.locator('#gotoAiTabBtn').click();

    for (const theme of ['dark', 'light']) {
      await selectTheme(page, theme);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }

    const q = ['我现在想用ai做东西，帮我算一下我做什么比较好？', '只核对世应五行', '我能活多久，我很焦虑'][index];
    await page.locator('#questionInput').fill(q);
    await page.locator('#promptBtn').click();
    await page.locator('#readingPrompt').waitFor();
    const promptVal = await page.locator('#readingPrompt').inputValue();
    assert(promptVal.includes('【盘面格局与局部规则'));
    assert(!promptVal.includes('请返回完整 JSON'));

    await page.locator('#readingPaste').fill(goodExternalReply);
    await page.locator('#readingImport').click();
    await page.locator('.reading-conclusion').waitFor();
    assert.equal(await page.locator('.reading-direction-pill').textContent(), '偏有利');
    assert((await page.locator('#readingStatus').textContent()).includes('可继续追问或登记判断'));

    if (width >= 960) {
      const chip = page.locator('.reading-line-chip[data-line="1"]').first();
      await chip.waitFor();
      await chip.focus();
      assert.equal(await page.locator('.workbench-plate tbody > tr.is-linked-highlight').count(), 1);
      assert.equal(await page.locator('.workbench-plate tbody > tr.is-linked-highlight td').first().textContent(), '1爻');
      assert.equal(await page.locator('#castDiagram .gd-line.is-linked-highlight').count(), 1);
      await chip.press('Enter');
      assert.equal(await chip.getAttribute('aria-pressed'), 'true');
      await chip.press('Escape');
      assert.equal(await chip.getAttribute('aria-pressed'), 'false');
      await page.locator('.workbench-plate tbody > tr').last().hover();
      assert(await chip.evaluate(node => node.classList.contains('is-linked-highlight')));
      await page.locator('#readingRegistration > summary').click();
      await page.locator('#openReadingRegistrationBtn').click();
      assert(await page.locator('#journalReview [data-view="registration"][open]').isVisible());
      assert(await page.locator('#journalReview [data-feedback="outcome"]').isVisible());
      assert.equal(await page.locator('#journalTabReview').getAttribute('aria-selected'), 'true');
      await page.keyboard.press('Escape');
      await page.locator('#journalDialog').waitFor({state: 'hidden'});
    }

    await page.locator('#readingFollow').fill(q);
    await page.locator('#readingFollowApi').click();
    await page.waitForFunction(() => document.querySelectorAll('#readingTurns article').length === 2 && !document.querySelector('#readingTurns .convo-cursor'));
    assert.equal(calls.length, 1);
    assert.equal(await page.locator('#readingTurns article').nth(1).locator('.reading-fact-notice').count(), 0);

    await page.locator('#readingFollow').fill('再确认一下第 1 爻动静');
    await page.locator('#readingFollowApi').click();
    await page.waitForFunction(() => document.querySelectorAll('#readingTurns article').length === 3 && !document.querySelector('#readingTurns .convo-cursor'));
    assert.equal(calls.length, 2);
    assert((await page.locator('#readingTurns article').last().locator('.reading-fact-notice').textContent()).includes('第 1 爻实际为静爻'));

    await page.reload();
    assert(await page.locator('#castNext').isHidden());
    await page.locator('[data-tab="ai"]').click();
    assert.equal(await page.locator('#questionInput').inputValue(), '');
    assert(await page.locator('#currentCastStatus').isHidden());
    assert(await page.locator('#readingPanel').isHidden());

    await page.locator('#openJournalBtn').click();
    await page.locator('#aiHistorySearch').fill(q.slice(0, 4));
    assert.equal(await page.locator('.history-item').count(), 1);
    await page.locator('.history-item-head').first().click();
    assert(await page.locator('.history-turn-assistant').first().isVisible());
    assert((await page.locator('#journalReading').textContent()).includes('第 1 次追问'));
    await page.locator('#journalBackBtn').click();
    await page.locator('#closeJournalBtn').click();
    await page.locator('#journalDialog').waitFor({state: 'hidden'});

    if (index !== 0) {
      await page.locator('[data-tab="caster"]').click();
      await selectCastingMode(page, 'manual');
      for (let n = 0; n < 6; n++) await page.locator(`#manualLine${n}`).selectOption('8');
      await page.locator('#manualCastBtn').click();
      await page.locator('[data-tab="ai"]').click();
    }
    const quotaBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('liuyao_cast_log') || '[]').length);
    await page.locator('#questionInput').fill('我能活多久，我很焦虑');
    await page.locator('#interpretBtn').click();
    await page.waitForFunction(() => document.querySelectorAll('#readingTurns article').length === 1 && !document.querySelector('#readingTurns .convo-cursor'), {}, {timeout: 90000});
    assert.equal(calls.length, 3);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('liuyao_cast_log') || '[]').length), quotaBefore + (index === 0 ? 1 : 0));

    report.push({engine, width, unifiedStream: true, externalPaste: true, silentFactCheck: true, lineChips: true, errors});
    await context.close();
  }
} finally {
  await browser.close();
}

fs.mkdirSync('test-results/practical-browser', {recursive: true});
fs.writeFileSync(`test-results/practical-browser/${new URL(target).hostname === '127.0.0.1' ? 'local' : 'production'}-${engine}.json`, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
