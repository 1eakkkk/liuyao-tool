import assert from 'node:assert/strict';
import { preview } from 'vite';
import { browserEngines, launchBrowser, selectCastingMode } from './browser-test-launch.js';

const server = await preview({ preview: { host: '127.0.0.1', port: 4394, strictPort: true } });
const site = server.resolvedUrls.local[0];
const endpoint = 'https://compat.example.test/compatible-mode/v1';
const packet = content => `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`;
try {
  for (const engine of browserEngines()) {
    const browser = await launchBrowser(engine);
    try {
      const page = await browser.newPage({ viewport: { width: engine === 'webkit' ? 320 : 390, height: 850 }, colorScheme: engine === 'webkit' ? 'dark' : 'light', reducedMotion: 'reduce', serviceWorkers: 'block' });
      const calls = [], unexpected = [], errors = [];
      let replyGate;
      const holdReply = () => {
        let release;
        replyGate = new Promise(resolve => { release = resolve; });
        return release;
      };
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(() => {
        localStorage.setItem('liuyao_deepseek_api_key', 'DEEPSEEK_MOCK_KEY');
        localStorage.setItem('liuyao_deepseek_model', 'deepseek-v4-pro');
      });
      await page.route('**/*', async route => {
        const request = route.request(), url = request.url();
        if (url.startsWith(site)) return route.continue();
        if (!url.startsWith(endpoint + '/')) { unexpected.push(url); return route.abort(); }
        calls.push({ url, method: request.method(), headers: request.headers(), body: request.postDataJSON() });
        if (url.endsWith('/models')) return route.fulfill({ json: { data: [{ id: 'mock-model' }] } });
        const body = calls.at(-1).body;
        await replyGate;
        return route.fulfill({ contentType: 'text/event-stream', body: packet('兼容接口流式模拟回答，第 1 爻与世爻相应。') });
      });
      await page.goto(site);
      await selectCastingMode(page,'manual');
      for (let n = 0; n < 6; n++) await page.locator(`#manualLine${n}`).selectOption('8');
      await page.locator('#manualCastBtn').click();
      await page.locator('#gotoAiTabBtn').click();
      await page.locator('#toggleSettingsBtn').click();
      assert.equal(await page.locator('#aiProviderSelect').inputValue(), 'deepseek');
      assert.equal(await page.locator('#activeProviderName').textContent(), 'DeepSeek');
      assert.equal(await page.locator('#activeProviderState').textContent(), '已保存');
      assert(await page.locator('#apiKeyInput').evaluate(input => input.readOnly));
      await page.locator('#providerTabs [data-value=custom]').click();
      await page.locator('#providerBaseUrl').fill(endpoint + '/chat/completions/');
      await page.locator('#providerModel').fill('mock-model');
      await page.locator('#providerKey').fill('COMPAT_MOCK_KEY');
      assert(await page.locator('#providerDraftStatus').isVisible());
      assert.equal(calls.length, 0);
      await page.locator('#testProviderBtn').click();
      await page.getByText('模型列表可访问。', { exact: false }).waitFor();
      assert.equal(await page.locator('#activeProviderName').textContent(), 'DeepSeek');
      assert.deepEqual(calls.map(c => [c.method, c.url]), [['GET', endpoint + '/models']]);
      assert.equal(calls[0].headers.authorization, 'Bearer COMPAT_MOCK_KEY');
      assert.equal(calls[0].body, null);
      await page.locator('#saveProviderBtn').click();
      assert.equal(await page.locator('#activeProviderName').textContent(), '自定义接口');
      assert.equal(await page.locator('#activeProviderState').textContent(), '已保存');
      assert(await page.locator('#providerDraftStatus').isHidden());
      const width = await page.locator('#aiSettings').evaluate(el => ({ view: el.clientWidth, scroll: el.scrollWidth }));
      assert(width.scroll <= width.view + 1);
      await page.locator('#closeSettingsBtn').click();
      await page.locator('#aiSettings').waitFor({state:'hidden'});
      await page.waitForFunction(() => document.activeElement.id === 'toggleSettingsBtn');
      await page.locator('#questionInput').fill('这个计划适合怎样推进？');
      await page.locator('#bgSwitch').click();
      await page.locator('#backgroundProviderNote').waitFor({state:'visible'});
      assert(await page.locator('#backgroundSearchBtn').isHidden());
      const release = holdReply();
      try {
        await page.locator('#interpretBtn').click();
        await page.locator('#readingStatus').filter({hasText:'正在调用 自定义接口 解读'}).waitFor();
      } finally { release(); }
      await page.waitForFunction(() => document.querySelector('#readingTurns .reading-conclusion')?.textContent.includes('兼容接口流式模拟回答'));
      assert((await page.locator('#readingTurns').textContent()).includes('未返回用量'));
      await page.locator('#readingFollow').fill('下一步怎么做？');
      await page.locator('#readingFollowApi').click();
      await page.waitForFunction(() => document.querySelectorAll('#readingTurns .reading-conclusion').length === 2);
      await page.locator('#openJournalBtn').click();
      await page.locator('#historyList .history-item-head').filter({hasText:'这个计划适合怎样推进？'}).click();
      await page.locator('.journal-record-meta > summary').click();
      const usage = page.locator('.journal-record-meta .history-item-meta');
      await usage.waitFor({state: 'visible'});
      const metadata = await usage.textContent();
      assert(metadata.includes('未返回用量'));
      assert(metadata.includes('费用以服务商账单为准'));
      await page.locator('#journalBackBtn').click();
      await page.locator('#closeJournalBtn').click();
      await page.locator('#journalDialog').waitFor({ state: 'hidden' });
      await page.locator('#toggleSettingsBtn').click();
      await page.locator('#providerTabs [data-value=deepseek]').click();
      await page.locator('#saveProviderBtn').click();
      assert(await page.locator('#apiKeyInput').evaluate(input => input.readOnly));
      await page.locator('#advancedSettings > summary').click();
      assert.equal(await page.locator('#modelSelect').inputValue(), 'deepseek-v4-pro');
      await page.locator('#closeSettingsBtn').click();
      await page.locator('#aiSettings').waitFor({state:'hidden'});
      await page.waitForFunction(() => document.activeElement.id === 'toggleSettingsBtn');
      await page.locator('#readingFollow').fill('再追问一次？');
      await page.locator('#readingFollowApi').click();
      await page.waitForFunction(() => document.querySelector('#readingStatus').textContent.includes('接口或模型已切换'));
      assert.equal(calls.length, 3);
      for (const call of calls.slice(1)) {
        assert.equal(call.url, endpoint + '/chat/completions');
        assert.equal(call.headers.authorization, 'Bearer COMPAT_MOCK_KEY');
        assert.deepEqual(Object.keys(call.body).sort(), ['messages', 'model', 'stream']);
      }
      assert.deepEqual(unexpected, []);
      assert.deepEqual(errors, []);
      console.log(`${engine}: settings, prefixed GET, ordinary/structured follow-ups, unknown usage, history, provider isolation passed`);
    } finally { await browser.close(); }
  }
} finally { await new Promise(resolve => server.httpServer.close(resolve)); }
