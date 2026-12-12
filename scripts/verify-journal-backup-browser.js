import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { preview } from 'vite';
import { browserEngines, launchBrowser } from './browser-test-launch.js';
import { journalFixture } from '../tests/fixtures/journal-backup.js';
import { registrationExport, REGISTRATION_KEY } from '../src/storage/judgment-registration.js';
import { FEEDBACK_KEY } from '../src/storage/outcome-feedback.js';
import { HISTORY_MAX, LS_KEY_HISTORY, LS_KEY_LIFETIME_STATS } from '../src/storage/history.js';
import { LS_KEY_CAST_LOG } from '../src/storage/cast-log.js';

const server = await preview({preview: {host: '127.0.0.1', port: 4387, strictPort: true}});
const target = server.resolvedUrls.local[0], origin = new URL(target).origin;
const output = 'test-results/journal-backup';
const fixture = await journalFixture();
const apiKey = 'liuyao_deepseek_api_key', providerKey = 'liuyao_ai_provider_v1';
await fs.mkdir(output, {recursive: true});

async function journal(browser, width, theme, stores = {}) {
  const context = await browser.newContext({
    viewport: {width, height: width > 600 ? 900 : 820}, hasTouch: width < 600,
    reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const blocked = [], errors = [];
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && ['GET', 'HEAD'].includes(route.request().method())) return route.continue();
    blocked.push(url.origin + url.pathname);
    return route.abort();
  });
  await context.addInitScript(({theme, stores}) => {
    localStorage.setItem('liuyao_onboarded', '1');
    localStorage.setItem('liuyao_theme', theme);
    for (const [key, raw] of Object.entries(stores)) localStorage.setItem(key, raw);
  }, {theme, stores});
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(target);
  await page.locator('#openJournalBtn').click();
  return {context, page, blocked, errors};
}

async function expectText(page, selector, text) {
  await page.locator(selector).filter({hasText: text}).waitFor({state: 'visible'});
}

async function upload(page, text, name = 'liuyao-backup.json', selector = '#journalBackupFile') {
  await page.locator(selector).setInputFiles({name, mimeType: 'application/json', buffer: Buffer.from(text)});
}

async function assertFits(page, selector) {
  const fits = await page.locator(selector).evaluate(element => {
    const rect = element.getBoundingClientRect();
    const dialog = element.closest('dialog').getBoundingClientRect();
    const body = element.closest('dialog').querySelector('.drawer-body');
    return rect.left >= dialog.left && rect.right <= dialog.right &&
      rect.top >= dialog.top && rect.bottom <= dialog.bottom && body.scrollWidth <= body.clientWidth + 1;
  });
  assert(fits, `${selector} fits the drawer and viewport`);
}

async function assertDrawerEdge(page, selector) {
  assert(await page.locator(selector).evaluate(dialog => {
    const style = getComputedStyle(dialog);
    return style.borderStyle === 'none' && style.outlineStyle === 'none' && style.boxShadow !== 'none';
  }), `${selector} uses a shadow with no frame or outline`);
}

async function verifyEmptyJournal(page, engine, theme) {
  await assertDrawerEdge(page, '#journalDialog');
  for (const selector of ['#aiHistorySearch', '#clearHistoryBtn', '.history-stats', '#exportFeedbackBtn', '#journalResetFilters']) {
    assert(await page.locator(selector).isHidden(), `empty journal hides ${selector}`);
  }
  await expectText(page, '#historyEmpty', '还没有问卦记录');
  await assertFits(page, '#journalBackupBtn');
  await page.screenshot({path: `${output}/${engine}-empty-${theme}.png`});
}

async function verify(engine) {
  const browser = await launchBrowser(engine, target);
  const sessions = [];
  try {
    const sender = await journal(browser, 1280, 'light', {
      ...fixture.stores, [apiKey]: 'synthetic-export-key', [providerKey]: '{"baseUrl":"https://synthetic.invalid/v1"}',
      [LS_KEY_CAST_LOG]: '[123]',
    });
    sessions.push(sender);
    await assertDrawerEdge(sender.page, '#journalDialog');
    assert(await sender.page.locator('#journalResetFilters').isHidden(), 'reset stays hidden on desktop');
    await sender.page.screenshot({path: `${output}/${engine}-with-records.png`});
    const narrowList = await journal(browser, 390, 'dark', fixture.stores);
    sessions.push(narrowList);
    const narrowJournalPage = narrowList.page;
    const reset = narrowJournalPage.locator('#journalResetFilters');
    const search = narrowJournalPage.locator('#aiHistorySearch');
    await search.fill('不存在的搜索词');
    await reset.waitFor({state:'visible'});
    assert.equal(await narrowJournalPage.locator('#historyList .history-item').count(), 0);
    await reset.click();
    assert.equal(await search.inputValue(), '');
    assert.equal(await narrowJournalPage.locator('#journalFilters [data-journal-filter=all]').getAttribute('aria-pressed'), 'true');
    assert.equal(await narrowJournalPage.locator('#historyList .history-item').count(), 1);
    assert.equal(await search.evaluate(node => node === document.activeElement), true, 'reset returns keyboard focus to search');
    await narrowJournalPage.locator('#journalFilters [data-journal-filter=pending]').click();
    await reset.waitFor({state:'visible'});
    await search.fill('不存在的搜索词');
    await reset.press('Enter');
    assert.equal(await search.inputValue(), '');
    assert.equal(await narrowJournalPage.locator('#journalFilters [data-journal-filter=all]').getAttribute('aria-pressed'), 'true');
    assert.equal(await narrowJournalPage.locator('#historyList .history-item').count(), 1);
    assert(await reset.isHidden());
    await search.fill('不存在的搜索词');
    await narrowJournalPage.setViewportSize({width:601,height:820});
    assert(await reset.isHidden(), 'reset hides immediately when viewport grows beyond 600px');
    await narrowJournalPage.setViewportSize({width:600,height:820});
    assert(await reset.isVisible(), 'reset reappears immediately when viewport narrows');
    await narrowJournalPage.setViewportSize({width:320,height:720});
    await assertFits(narrowJournalPage, '#journalResetFilters');
    await narrowJournalPage.screenshot({path:`${output}/${engine}-mobile-no-matches.png`});
    await sender.page.locator('#journalBackupBtn').click();
    assert(await sender.page.evaluate(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      return ['#journalBackup', '.history-stats', '#registrationLibrary'].every((selector, i, rows) =>
        i === 0 || rect(selector).top - rect(rows[i - 1]).bottom >= 11.5);
    }), 'backup, usage and registration controls have distinct spacing');
    assert(await sender.page.locator('#registrationLibrary > summary').evaluate(summary => {
      const label = summary.querySelector('.registration-summary-label');
      const count = label.querySelector('#registrationCount');
      const icon = summary.querySelector('.journal-chevron');
      return count.getBoundingClientRect().right < summary.getBoundingClientRect().left + summary.clientWidth / 2 &&
        icon.getBoundingClientRect().left > label.getBoundingClientRect().right &&
        summary.querySelectorAll('.journal-chevron').length === 1;
    }), 'registration count stays by the label, with a single right-side arrow');
    const usage = sender.page.locator('.history-stats > summary');
    assert.equal(await usage.evaluate(node => node.parentElement.open), false);
    for (const expanded of [true, false]) {
      await usage.click();
      await sender.page.waitForFunction(expected => {
        const details = document.querySelector('.history-stats');
        const arrow = details.querySelector('summary .journal-chevron');
        const matrix = new DOMMatrixReadOnly(getComputedStyle(arrow).transform);
        return details.open === expected && (expected ? matrix.a < 0 : matrix.a > 0);
      }, expanded, {timeout: 3000});
    }
    await sender.page.screenshot({path: `${output}/${engine}-backup-expanded.png`});
    const exporting = sender.page.waitForEvent('download');
    await sender.page.locator('#exportJournalBackupBtn').click();
    const download = await exporting;
    assert.match(download.suggestedFilename(), /^liuyao-backup-\d{8}-\d{4}\.json$/);
    const raw = await fs.readFile(await download.path(), 'utf8');
    assert.doesNotMatch(raw, /synthetic|baseUrl|apiKey|cast_log/);
    const file = JSON.parse(raw);
    assert.deepEqual(Object.keys(file.data), ['history', 'registrations', 'feedback']);
    await expectText(sender.page, '#journalBackupStatus', '已生成卦簿备份文件');
    await sender.page.screenshot({path: `${output}/${engine}-desktop-export.png`});

    await sender.page.locator('#journalBackupCrypto > summary').click();
    await sender.page.locator('#journalBackupPassphrase').fill('browser-test-passphrase');
    const waiting = sender.page.waitForEvent('download');
    await sender.page.locator('#exportJournalBackupBtn').click();
    const encrypted = await waiting;
    assert.match(encrypted.suggestedFilename(), /backup-encrypted/);
    const encryptedText = await fs.readFile(await encrypted.path(), 'utf8');
    assert(!encryptedText.includes(fixture.registration.snapshot.answer));
    await sender.page.locator('#journalBackBtn').click();
    await sender.page.locator('#journalBackupBtn').click();
    assert.equal(await sender.page.locator('#journalBackupPassphrase').inputValue(), '');

    const quota = JSON.stringify([Date.now() - 3000, Date.now() - 2000, Date.now() - 1000]);
    const history = Array.from({length: HISTORY_MAX}, (_, i) => ({id: i, ts: i + 1, question: '已有的本机记录'}));
    const local = {
      [LS_KEY_HISTORY]: JSON.stringify(history), [LS_KEY_CAST_LOG]: quota,
      [LS_KEY_LIFETIME_STATS]: '{"tokens":16,"cost":0.25}', [apiKey]: 'synthetic-receiver-key',
    };
    const receiver = await journal(browser, 390, 'dark', local);
    sessions.push(receiver);
    const page = receiver.page;
    await page.locator('#journalBackupBtn').click();
    const readStorage = key => page.evaluate(key => localStorage.getItem(key), key);
    assert(await page.locator('#journalBackupFile').isHidden());
    await upload(page, '{"broken":');
    await expectText(page, '#journalBackupStatus', '无法读取这个 JSON 文件');
    assert.equal(await readStorage(LS_KEY_HISTORY), local[LS_KEY_HISTORY]);
    await upload(page, raw, `${'long-filename-'.repeat(12)}.json`);
    await expectText(page, '#journalBackupCounts', '历史新增 1 条');
    await expectText(page, '#journalBackupCounts', '判断登记新增 1 条');
    await expectText(page, '#journalBackupCounts', '事后反馈新增 1 条');
    await expectText(page, '#journalBackupLimit', '只保留最新 200 条');
    const confirm = page.locator('#confirmJournalBackupBtn');
    await confirm.scrollIntoViewIfNeeded();
    await assertFits(page, '#confirmJournalBackupBtn');
    await page.screenshot({path: `${output}/${engine}-390-dark-preview.png`});
    assert.equal(await readStorage(FEEDBACK_KEY), null);
    await page.locator('#cancelJournalBackupBtn').click();
    assert.equal(await readStorage(LS_KEY_HISTORY), local[LS_KEY_HISTORY]);
    await upload(page, raw);
    await confirm.click();
    await expectText(page, '#journalBackupStatus', '已合并 1 条历史、1 条判断登记、1 条实际结果、1 条事后反馈');
    const restored = JSON.parse(await readStorage(LS_KEY_HISTORY));
    assert.equal(restored.length, HISTORY_MAX);
    const record = restored.at(-1);
    assert.deepEqual(record.turns, fixture.record.turns);
    assert.equal(record.cast.canonical.meta.cast_id, 'journal-test-cast');
    assert.equal(JSON.parse(await readStorage(REGISTRATION_KEY)).entries[0].registrationHash, fixture.registration.registrationHash);
    assert.equal(JSON.parse(await readStorage(FEEDBACK_KEY)).entries[0].note, fixture.feedback.note);
    for (const key of [LS_KEY_CAST_LOG, LS_KEY_LIFETIME_STATS, apiKey]) assert.equal(await readStorage(key), local[key]);
    await upload(page, raw);
    await expectText(page, '#journalBackupStatus', '已存在 3 条');
    assert(await page.locator('#journalBackupPreview').isHidden());

    await upload(page, encryptedText);
    await page.locator('#journalBackupPassphrase').fill('browser-test-passphrase');
    await page.locator('#decryptJournalBackupBtn').click();
    await expectText(page, '#journalBackupStatus', '已存在 3 条');

    const narrow = await journal(browser, 320, 'light');
    sessions.push(narrow);
    const narrowPage = narrow.page;
    await verifyEmptyJournal(narrowPage, engine, 'light');
    const dark = await journal(browser, 390, 'dark');
    sessions.push(dark);
    await verifyEmptyJournal(dark.page, engine, 'dark');
    await dark.page.locator('#journalBackupBtn').click();
    await assertFits(dark.page, '#chooseJournalBackupBtn');
    await dark.page.screenshot({path: `${output}/${engine}-390-dark-backup-expanded.png`});
    await dark.page.locator('#closeJournalBtn').click();
    await dark.page.locator('#openSettingsBtn').click();
    await assertDrawerEdge(dark.page, '#aiSettings');
    await dark.page.locator('#saveKeyBtn').click();
    await expectText(dark.page, '#settingsFeedback', 'Key 不能为空');
    assert(await dark.page.locator('#settingsFeedback').evaluate(toast => getComputedStyle(toast).position === 'absolute'));

    await narrowPage.locator('#journalBackupBtn').click();
    await narrowPage.locator('#registrationLibrary > summary').click();
    assert(await narrowPage.locator('#exportFeedbackBtn').isHidden());
    await narrowPage.locator('#registrationLibrary > summary').click();
    let emptyDownloads = 0;
    narrowPage.on('download', () => emptyDownloads++);
    await narrowPage.locator('#exportJournalBackupBtn').click();
    await expectText(narrowPage, '#journalBackupStatus', '当前暂无可备份的记录');
    const legacy = JSON.stringify(registrationExport(fixture.registration));
    await upload(narrowPage, legacy, 'judgment.json');
    await expectText(narrowPage, '#journalBackupStatus', '旧版判断登记备份');
    await assertFits(narrowPage, '#openLegacyRegistrationImportBtn');
    await narrowPage.screenshot({path: `${output}/${engine}-320-legacy.png`});
    await narrowPage.locator('#openLegacyRegistrationImportBtn').click();
    await narrowPage.locator('#chooseRegistrationFileBtn').waitFor({state: 'visible'});
    await upload(narrowPage, legacy, 'judgment.json', '#registrationImportFile');
    await narrowPage.locator('#registrationImportConfirm').click();
    await expectText(narrowPage, '#registrationImportStatus', '已导入 1 条登记');
    assert.equal(await narrowPage.evaluate(key => JSON.parse(localStorage.getItem(key)).entries.length, REGISTRATION_KEY), 1);
    assert.equal(emptyDownloads, 0);
    for (const {blocked, errors} of sessions) {
      assert.deepEqual(blocked, [], 'no network outside the static preview or non-read requests');
      assert.deepEqual(errors, []);
    }
    console.log(`${engine}: journal backup verified at 1280px, 390px and 320px without external or API requests`);
  } finally {
    await Promise.all(sessions.map(session => session.context.close()));
    await browser.close();
  }
}

try {
  for (const engine of browserEngines()) await verify(engine);
} finally { server.httpServer.close(); }
