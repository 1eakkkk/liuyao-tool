import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { preview } from 'vite';
import { browserEngines, launchBrowser } from './browser-test-launch.js';
import { journalFixture } from '../tests/fixtures/journal-backup.js';
import { hashOutput } from '../src/ai/output/context.js';
import { LS_KEY_HISTORY } from '../src/storage/history.js';
import { FEEDBACK_KEY, feedbackSnapshot } from '../src/storage/outcome-feedback.js';
import { REGISTRATION_KEY } from '../src/storage/judgment-registration.js';

const target = process.argv[2];
const server = target ? null : await preview({preview:{port:4337, strictPort:true}});
const url = target || server.resolvedUrls.local[0];
const out = 'test-results/reading';
const {record, registration, feedback} = await journalFixture();
// Exercise legacy structured records as stored data. The live composer uses
// the current protocol and is exercised by verify-practical-browser.js.
record.turns[1].text = '【倾向：偏有利】\n可以先整理书目，从初爻看起。<img src=x onerror=alert(1)>\n' +
  ('\n' + '试着按自己的时间安排阅读，再根据已经记下的笔记调整。'.repeat(12) + '\n').repeat(7) +
  '\n以下为 AI 判断；格式与引用检查不代表预测正确。规则和其来源事实不重复计为依据。\n旧版依据。';
const snapshot = feedbackSnapshot(record);
const snapshotHash = await hashOutput(snapshot);
const {registrationHash: _, observations: __, ...oldRegistration} = registration;
const old = {...oldRegistration, snapshot, snapshotHash};
const storedRegistration = {...old, registrationHash:await hashOutput(old), observations:[]};
const stores = {
  [LS_KEY_HISTORY]:JSON.stringify([record]),
  [REGISTRATION_KEY]:JSON.stringify({version:1, entries:[storedRegistration]}),
  [FEEDBACK_KEY]:JSON.stringify({version:1, entries:[{...feedback, snapshot, snapshotHash}]}),
};
await fs.mkdir(out, {recursive:true});

async function drive(browser, engine, width) {
  const context = await browser.newContext({viewport:{width,height:880}, serviceWorkers:'block', reducedMotion:'reduce'});
  try {
    await context.addInitScript(stores => {
      if (!sessionStorage.getItem('journal-fixture')) {
        for (const [key, data] of Object.entries(stores)) localStorage.setItem(key, data);
        localStorage.setItem('liuyao_onboarded', '1');
        sessionStorage.setItem('journal-fixture', '1');
      }
      Object.defineProperty(navigator, 'clipboard', {value:{
        writeText:async value => { window.copiedJournalText = value; },
      }});
    }, stores);
    const calls = [], errors = [];
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === new URL(url).origin) return route.continue();
      calls.push(route.request().url());
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-12-15T08:00:00+08:00'));
    await page.goto(url);
    const click = selector => page.locator(selector).click();
    const again = () => click('.history-item-head');
    const read = key => page.evaluate(key => localStorage.getItem(key), key);
    const body = page.locator('.journal-body');
    await click('#openJournalBtn');
    await click('#gotoOverdueRegistrationsBtn');
    assert.equal(await page.locator('[data-journal-filter=overdue]').getAttribute('aria-pressed'), 'true');
    const row = page.locator('.history-item-head');
    await row.focus();
    await page.keyboard.press('Enter');
    assert(await page.locator('#journalReading').isVisible());
    assert(await page.locator('#journalPlate').isHidden());
    assert.equal(await page.locator('#journalReading .journal-question').textContent(), record.question);
    assert.equal(await page.locator('#journalReading img').count(), 0);
    assert.equal(await page.locator('#journalReading .journal-turn-header .journal-direction').first().textContent(), '偏有利');
    assert(!((await page.locator('#historyList').textContent()).includes('结构化')));
    assert(!(await page.locator('.journal-prose').first().textContent()).startsWith('【倾向'));
    const evidence = page.locator('.history-reading-evidence');
    assert.equal(await evidence.evaluate(node => node.open), false);
    await click('.history-reading-evidence > summary');
    assert.match(await evidence.textContent(), /旧版依据/);
    assert.equal(await evidence.locator('.acc-plus').count(), 0);
    await click('#journalMoreBtn');
    await click('#copyJournalReadingBtn');
    assert((await page.evaluate(() => window.copiedJournalText)).includes(record.turns[1].text));
    assert.equal(await read(LS_KEY_HISTORY), stores[LS_KEY_HISTORY]);
    await body.evaluate(node => {node.scrollTop = 120;});
    const scroll = await body.evaluate(node=>node.scrollTop);
    assert(scroll > 0);
    await click('#journalTabReview');
    assert(await page.locator('#journalReview [data-registration=outcome]').isVisible());
    await page.locator('[data-feedback=note]').fill('暂未保存的反馈草稿');
    await click('#journalTabReading');
    assert.equal(await body.evaluate(node=>node.scrollTop), scroll);
    await click('#journalBackBtn');
    assert(await row.evaluate(node=>node === document.activeElement));
    assert.equal(await page.locator('[data-journal-filter=overdue]').getAttribute('aria-pressed'), 'true');
    await again();
    await click('#journalTabReview');
    assert.equal(await page.locator('[data-feedback=note]').inputValue(), '暂未保存的反馈草稿');
    assert.equal(await read(LS_KEY_HISTORY), stores[LS_KEY_HISTORY]);
    assert.equal(await read(REGISTRATION_KEY), stores[REGISTRATION_KEY]);
    assert.equal(await read(FEEDBACK_KEY), stores[FEEDBACK_KEY]);

    const download = page.waitForEvent('download');
    await click('[data-action=feedback-export]');
    const exported = JSON.parse(await fs.readFile(await (await download).path(), 'utf8'));
    assert.equal(exported.snapshotHash, snapshotHash);
    assert.equal(exported.feedback.note, feedback.note);
    await click('#journalMoreBtn');
    await click('.history-item-del');
    await click('#confirmCancelBtn');
    assert.equal(await read(LS_KEY_HISTORY), stores[LS_KEY_HISTORY]);
    await click('.history-item-del');
    await click('#confirmOkBtn');
    await page.waitForFunction(key => JSON.parse(localStorage.getItem(key)).length === 0, LS_KEY_HISTORY);
    assert.equal(await read(REGISTRATION_KEY), stores[REGISTRATION_KEY]);
    assert.equal(await read(FEEDBACK_KEY), stores[FEEDBACK_KEY]);
    assert.match(await row.textContent(), /独立/);
    await again();
    await click('#journalTabReview');
    assert.match(await page.locator('#journalReview').textContent(), /独立记录/);
    await page.locator('#journalReview [data-registration=note]').fill('移除历史后仍可追加实际情况');
    await page.locator('#journalReview [data-registration=observedOn]').fill('2026-12-14');
    await page.locator('#journalReview [data-registration=outcome]').selectOption('partial');
    await click('#journalReview [data-action=registration-observe]');
    await page.locator('#journalReview li', {hasText:'移除历史后仍可追加实际情况'}).waitFor();
    const after = JSON.parse(await read(REGISTRATION_KEY)).entries[0];
    assert.equal(after.registrationHash, storedRegistration.registrationHash);
    assert.equal(after.snapshotHash, snapshotHash);
    await page.screenshot({path:out + '/legacy-review-' + engine + '-' + width + '.png'});
    assert.deepEqual(calls, []);
    assert.deepEqual(errors, []);
    console.log(engine, width, 'legacy journal, copy, fingerprint and standalone review passed');
  } finally {
    await context.close();
  }
}

try {
  for (const engine of browserEngines()) {
    const browser = await launchBrowser(engine, url);
    try {
      for (const width of [1440, 390, 320]) await drive(browser, engine, width);
    } finally {
      await browser.close();
    }
  }
} finally {
  if (server) await new Promise(resolve => server.httpServer.close(resolve));
}
