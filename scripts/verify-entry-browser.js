import {preview} from 'vite';
import {browserEngines,launchBrowser,selectAppPanel,openAppHelp, selectCastingMode } from './browser-test-launch.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
const target=process.argv[2],server=target?null:await preview({preview:{port:4358,strictPort:true}});
fs.mkdirSync('test-results/entry',{recursive:true});
const report=[];

async function readPlateImage(page) {
  const download = page.locator('#downloadPlateImageBtn');
  await download.waitFor();
  const src = await page.locator('#plateImagePreview').getAttribute('src');
  assert(src.startsWith('data:image/png;base64,'));
  const data = Buffer.from(src.split(',')[1], 'base64');
  const png = PNG.sync.read(data);
  assert.equal(png.width, 1120);
  assert(png.height > png.width);
  return {src, data, png};
}

async function verifyPlateImageActions(page, engine) {
  const trigger = page.locator('#openPlateImageBtn');
  const include = page.locator('#plateImageIncludeQuestion');
  const preview = page.locator('#plateImagePreview');
  const copy = page.locator('#copyPlateImageBtn');
  await trigger.click();
  const initial = await readPlateImage(page);
  assert.equal(await include.getAttribute('aria-checked'), 'false');
  assert(!(await page.evaluate(() => window.imageWords.join(''))).includes('后续维护'));
  fs.writeFileSync(`test-results/entry/${engine}-plate-moving.png`, initial.data);

  await include.click();
  await page.waitForFunction(previous => {
    const source = document.getElementById('plateImagePreview').getAttribute('src');
    return document.getElementById('plateImageIncludeQuestion').getAttribute('aria-checked') === 'true' && source && source !== previous;
  }, initial.src);
  const included = await readPlateImage(page);
  assert(included.png.height > initial.png.height);
  assert((await page.evaluate(() => window.imageWords.join(''))).includes('后续维护'));
  fs.writeFileSync(`test-results/entry/${engine}-plate-with-question.png`, included.data);
  await page.evaluate(() => {
    const toggle = document.getElementById('plateImageIncludeQuestion');
    toggle.click(); toggle.click(); toggle.click();
    if (document.getElementById('plateImagePreview').hasAttribute('src')) throw Error('Stale private image still visible');
    if (!document.getElementById('plateImageActions').hidden) throw Error('Stale private image still available');
  });
  assert.equal((await readPlateImage(page)).src, initial.src);

  const downloadEvent = page.waitForEvent('download');
  await page.locator('#downloadPlateImageBtn').click();
  const download = await downloadEvent;
  assert.match(download.suggestedFilename(), /^一念六爻-排盘-2026-10-01\.png$/);
  assert(fs.readFileSync(await download.path()).equals(initial.data));
  await copy.click();
  await page.locator('#plateImageStatus').filter({hasText: '已复制图片'}).waitFor();
  assert.equal(await page.evaluate(() => window.lastCopiedPng), initial.data.length);
  await page.evaluate(() => { window.denyImageClipboard = true; });
  await copy.click();
  await page.locator('#plateImageStatus').filter({hasText: '无法复制图片'}).waitFor();
  await page.locator('#sharePlateImageBtn').click();
  assert.equal(await page.evaluate(() => window.sharedPng), initial.data.length);
  assert((await page.locator('#openPlateImageOriginal').getAttribute('href')).startsWith('blob:'));
  await page.keyboard.press('Escape');
  await page.locator('#plateImageDialog').waitFor({state: 'hidden'});
  await page.waitForFunction(() => document.activeElement?.id === 'openPlateImageBtn');
  assert.equal(await preview.getAttribute('src'), null);
}

async function verifyChatChoices(page, engine, prompt) {
  const destinations = [
    ['DeepSeek', 'https://chat.deepseek.com/', 'dpsk://chat/new'],
    ['豆包', 'https://www.doubao.com/chat/', 'doubao://doubao-chat'],
    ['千问', 'https://www.qianwen.com/', 'tongyi://page/root'],
    ['ChatGPT', 'https://chatgpt.com/', 'chatgpt://'],
  ];
  const link = page.locator('#openAiChat');
  const fallback = page.locator('#plateCopyFallback');
  const quota = () => page.evaluate(() => localStorage.getItem('liuyao_cast_log'));
  const before = await quota();
  await page.evaluate(() => {
    window.launches = [];
    window.open = (...args) => { window.launches.push({args}); return null; };
    document.getElementById('retryChatApp').addEventListener('click', event => {
      event.preventDefault();
      window.launches.push({app:event.currentTarget.href, text:window.lastCopied});
    });
  });
  const retry = page.locator('#retryChatApp');
  assert(await retry.isHidden());
  assert.match(await page.innerText('#handoffTitle'), /App/);
  for (const [index, [name, url, app]] of destinations.entries()) {
    await page.evaluate(() => { window.lastCopied = null; });
    const button = page.getByRole('button', {name, exact:true});
    const box = await button.boundingBox();
    assert(box.width >= 44 && box.height >= 44);
    await button.tap();
    const launches = await page.evaluate(() => window.launches);
    assert.equal(launches.length, index + 1);
    assert.equal(launches[index].app, app);
    assert(await retry.isVisible());
    assert.equal(launches[index].text, prompt, 'copy the full, current question before opening the chat');
    assert.equal(await link.getAttribute('href'), url);
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
    assert(await link.isVisible());
    if (engine === 'chromium') assert.match(await page.innerText('#platePromptHint'), /微信.*长按/);
  }
  await retry.tap();
  assert.equal(await page.evaluate(() => window.launches.at(-1).app), 'chatgpt://');
  await page.locator('.ai-handoff').screenshot({path:'test-results/entry/' + engine + '-app-retry.png'});
  await page.locator('#manualPrompt').tap();
  assert.equal(await fallback.inputValue(), prompt);
  await page.evaluate(() => { window.denyCopy = true; });
  await page.locator('[data-chat]').nth(1).tap();
  assert.equal(await page.evaluate(() => window.launches.length), 5);
  assert(await retry.isHidden());
  assert.equal(await link.getAttribute('href'), destinations[1][1]);
  assert(await fallback.evaluate(node => node.selectionStart === 0 && node.selectionEnd === node.value.length));
  await page.locator('.ai-handoff').screenshot({path:'test-results/entry/' + engine + '-manual-copy.png'});
  await page.evaluate(() => {
    window.denyCopy = false;
    window.savedWrite = navigator.clipboard.writeText;
    navigator.clipboard.writeText = () => new Promise(resolve => { window.finishCopy = resolve; });
  });
  await page.locator('[data-chat]').first().tap();
  await page.evaluate(() => { navigator.clipboard.writeText = window.savedWrite; });
  await page.locator('#copyPlateTextBtn').tap();
  await page.evaluate(() => window.finishCopy());
  assert.equal(await page.evaluate(() => window.launches.length), 5, 'stale clipboard work must not launch an AI');
  assert(await link.isHidden());
  assert.equal(await quota(), before);
}

async function verifyPlateViews(browser, base, engine) {
  const page = await browser.newPage({
    viewport:{width:390, height:844}, serviceWorkers:'block', reducedMotion:'reduce',
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const simple = page.locator('[data-plate-view=simple]');
  const professional = page.locator('[data-plate-view=pro]');
  const quota = () => page.evaluate(() => localStorage.getItem('liuyao_cast_log'));
  const history = () => page.evaluate(() => JSON.parse(localStorage.getItem('liuyao_interpret_history') || '[]'));
  const plate = page.locator('#plateWrap');
  const expand = page.locator('#expandPlate');
  const snap = name => page.screenshot({path:'test-results/entry/' + engine + '-view-' + name + '.png',animations:'disabled'});
  try {
    await page.goto(base);
    assert(await simple.isHidden());
    const question = '这次学习计划如何安排？\n<先复习哪一门>\n' + '很长的补充说明'.repeat(42);
    await page.fill('#castQuestionInput', question);
    await selectCastingMode(page, 'manual');
    for (const [i, value] of [...'966866'].entries()) await page.selectOption('#manualLine' + i, value);
    await page.click('#manualCastBtn');
    await simple.waitFor();
    assert(await page.locator('.plate-view-bar button, #toggleQuestion, #expandPlate').evaluateAll(buttons =>
      buttons.every(button => button.offsetHeight >= 44 && button.offsetWidth >= 44)));
    assert(await page.locator('.plate-view-bar button').evaluateAll(buttons => buttons.every(button => {
      const {x,y,width,height} = button.getBoundingClientRect();
      return document.elementFromPoint(x + width/2, y + height/2) === button;
    })));
    const before = await quota();
    const text = await plate.textContent();
    assert.equal(await simple.getAttribute('aria-pressed'), 'true');
    assert.equal(await page.textContent('#plateQuestion'), question);
    const questionBox = page.locator('#plateQuestion');
    const compactHeight = (await questionBox.boundingBox()).height;
    await page.click('#toggleQuestion');
    assert((await questionBox.boundingBox()).height > compactHeight);
    await page.click('#toggleQuestion');
    assert.equal((await questionBox.boundingBox()).height, compactHeight);
    assert(await page.locator('#localReading').isVisible());
    assert(await page.locator('.question-composer').isHidden());
    assert(await plate.isHidden() && await page.locator('#castCalendarSummary').isHidden());
    assert(await page.locator('#castDiagram .plate-rule-tag').first().isHidden());
    await page.locator('#castSummary').evaluate(el => el.scrollIntoView({block:'start'}));
    await snap('simple');
    await expand.press('Enter');
    assert(await plate.isVisible());
    assert.equal(await expand.getAttribute('aria-expanded'), 'true');
    await expand.click();
    assert(await plate.isHidden());
    await professional.press('Space');
    assert(await plate.isVisible());
    assert(await page.locator('#castCalendarSummary').isVisible());
    assert.equal(await professional.getAttribute('aria-pressed'), 'true');
    await page.setViewportSize({width:1280, height:900});
    await page.locator('#castWorkbench #readingWorkspace').waitFor();
    await page.fill('#questionInput', '尚未提交的解读草稿');
    await simple.click();
    assert(await page.locator('#castWorkbench').isHidden());
    assert.equal(await page.textContent('#plateQuestion'), question);
    assert.equal(await page.inputValue('#questionInput'), '尚未提交的解读草稿');
    assert.equal(await plate.textContent(), text);
    assert.equal(await quota(), before);
    assert.deepEqual(await history(), []);
    await snap('desktop');
    const save = page.locator('#saveCast');
    await save.click();
    assert(await page.locator('#journalDialog').isHidden());
    assert(await page.locator('#localReading').isVisible());
    assert.match(await save.textContent(), /已存.*查看/);
    assert.equal(await save.getAttribute('aria-haspopup'), 'dialog');
    assert.equal((await history()).length, 1);
    for (let i = 0; i < 2; i++) {
      await save.click();
      await page.locator('#journalPlate').waitFor();
      assert.equal((await history()).length, 1);
      assert.equal((await history())[0].question, question);
      assert.equal((await history())[0].type, 'plate');
      assert.match(await page.textContent('#journalPlate'), /地雷复/);
      assert.match(await page.textContent('#aiStats'), /AI解读0.*仅存卦盘1/);
      await page.click('#journalBackBtn');
      await page.click('#closeJournalBtn');
      await page.locator('#journalDialog').waitFor({state:'hidden'});
    }
    await page.click('#gotoAiTabBtn');
    await page.fill('#questionInput', question);
    await page.click('#promptBtn');
    await page.locator('#readingPrompt').waitFor();
    const prompt = await page.inputValue('#readingPrompt');
    assert(prompt.includes(question));
    await page.fill('#readingPaste', '第1爻可供对照。');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {configurable:true, value:'hidden'});
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.click('#viewCurrentCastBtn');
    await professional.click();
    assert.equal(await page.inputValue('#readingPrompt'), prompt);
    assert.equal(await page.inputValue('#readingPaste'), '第1爻可供对照。');
    await page.click('#readingImport');
    await page.locator('.reading-line-chip').first().waitFor();
    assert.equal((await history()).length, 1);
    assert.equal((await history())[0].type, 'structured');
    await simple.click();
    await page.click('#gotoAiTabBtn');
    await page.locator('.reading-line-chip').first().click();
    assert(await plate.isVisible());
    assert.equal(await expand.getAttribute('aria-expanded'), 'true');
    assert.equal(await quota(), before);
    await professional.click();
    await page.goto(new URL('?c=888888&t=' + (1760000000000).toString(36) + '.480', base).href);
    await professional.waitFor();
    assert.equal(await professional.getAttribute('aria-pressed'), 'true');
    assert(await page.locator('#plateQuestion').isHidden());
    assert(await plate.isVisible());
    await simple.click();
    await page.reload();
    await simple.waitFor();
    assert.equal(await simple.getAttribute('aria-pressed'), 'true');
    assert(await plate.isHidden());
    assert.equal(await save.textContent(), '存入卦簿');
    await page.setViewportSize({width:320, height:700});
    await save.click();
    await snap('saved');
    assert(await page.locator('#journalDialog').isHidden());
    const secondId = (await history())[1].id;
    await page.click('#gotoAiTabBtn');
    const adopted = '收到分享后补上的问题';
    await page.fill('#questionInput', adopted);
    await page.click('#promptBtn');
    await page.locator('#readingPrompt').waitFor();
    await page.click('#viewCurrentCastBtn');
    assert.equal(await page.textContent('#plateQuestion'), adopted);
    assert.match(await page.textContent('#platePromptHint'), /问题和卦盘/);
    assert.equal((await history()).length, 2);
    assert.equal((await history())[1].id, secondId);
    assert.equal((await history())[1].question, adopted);
    await save.click();
    await page.locator('#journalPlate').waitFor();
    assert.equal(await page.getAttribute('#journalDetail', 'data-id'), secondId);
    await page.click('#journalMoreBtn');
    await page.click('#journalMore [data-action=delete]');
    await page.click('#confirmOkBtn');
    await page.click('#closeJournalBtn');
    await page.locator('#journalDialog').waitFor({state:'hidden'});
    assert.equal(await save.textContent(), '存入卦簿');
    assert.equal((await history()).length, 1);
    await save.click();
    const resaved = await history();
    assert.equal(resaved.length, 2);
    assert.equal(resaved[1].question, adopted);
    assert.equal(resaved[1].type, 'plate');
    assert.notEqual(resaved[1].id, secondId);
    assert.equal(await quota(), before);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function verifyLaunchModes(browser, base, engine) {
  const cases = engine === 'chromium'
    ? [['android', 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36'],
       ['client', 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile LiuyaoAndroid/1']]
    : [['wechat-ios', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) Mobile MicroMessenger/8.0.56']];
  for (const [mode, userAgent] of [...cases, ['desktop', undefined]]) {
    const phone = !!userAgent;
    const page = await browser.newPage({userAgent, viewport:{width:phone ? 320 : 1280, height:830},
      isMobile:phone, hasTouch:phone, serviceWorkers:'block', reducedMotion:'reduce'});
    try {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {value:{writeText:async text => { window.copied = text; }}});
        window.links = [];
        Object.defineProperty(navigator, 'share', {value: async data => {
          window.shared = data;
          throw new DOMException('Cancelled', 'AbortError');
        }});
        window.open = (...args) => { window.links.push(args); return null; };
        document.addEventListener('click', event => {
          if (event.target.id === 'retryChatApp') {
            event.preventDefault();
            window.links.push([event.target.href]);
          }
        });
      });
      await page.goto(base);
      await selectCastingMode(page, 'quick');
      const question = '这一周怎样安排学习？';
      await page.fill('#castQuestionInput', question);
      await page.locator('#castBtn').click();
      const choices = page.locator('.chat-choices button');
      await choices.first().waitFor();
      const original = page.url();
      for (let i = 0; i < 4; i++) {
        const choice = choices.nth(i);
        const {chat, app, package: id} = await choice.evaluate(node => ({...node.dataset}));
        await choice.click();
        const {links, copied} = await page.evaluate(() => ({links:window.links, copied:window.copied}));
        assert.equal(links.length, i + 1);
        assert(copied.includes(question));
        if (mode === 'android') {
          const [scheme, path] = (i === 3 ? chat : app).split('://');
          assert.deepEqual(links[i], ['intent://' + path + '#Intent;scheme=' + scheme + ';package=' + id +
            ';S.browser_fallback_url=' + encodeURIComponent(original + '#handoffTitle') + ';end']);
        } else if (phone) assert.deepEqual(links[i], [app]);
        else assert.deepEqual(links[i], [chat, '_blank', 'noopener,noreferrer']);
        assert.equal(await page.locator('#retryChatApp').isVisible(), phone);
        assert.equal(page.url(), original);
      }
      const share = page.locator('#sharePrompt');
      assert.equal(await share.isVisible(), phone);
      assert.equal(await page.evaluate(() => window.shared), undefined);
      if (phone) {
        await share.tap();
        const result = await page.evaluate(() => ({shared:window.shared, copied:window.copied, links:window.links}));
        assert.deepEqual(result.shared, {text: result.copied});
        assert.equal(result.links.length, 4);
        assert.equal(page.url(), original);
        assert(await page.locator('#retryChatApp').isVisible());
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.locator('.ai-handoff').screenshot({path:'test-results/entry/' + engine + '-' + mode + '.png'});
    } finally { await page.close(); }
  }
}

async function verifyFirstPrompt(browser, base, engine) {
  const page = await browser.newPage({
    viewport: {width: 390, height: 820}, isMobile: true, hasTouch: true,
    serviceWorkers: 'block', reducedMotion: 'reduce',
    userAgent: engine === 'chromium'
      ? 'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.56'
      : 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1',
  });
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {value: {
      writeText: async text => {
        if (window.denyCopy) throw new DOMException('Denied', 'NotAllowedError');
        window.lastCopied = text;
      },
    }}));
    await page.addInitScript(() => Object.defineProperty(navigator, 'share', {value:undefined}));
    const external = [];
    await page.route('**/*', route => {
      const req = route.request();
      if (new URL(req.url()).origin === new URL(base).origin && req.method() === 'GET') return route.continue();
      external.push(new URL(req.url()).origin);
      return route.abort();
    });
    await page.goto(base);
    const input = page.locator('#castQuestionInput');
    const example = page.locator('[data-example]').first();
    await example.tap();
    assert.equal(await input.inputValue(), await example.getAttribute('data-example'));
    assert.equal(await page.inputValue('#questionInput'), await input.inputValue());
    assert(await example.isHidden());
    await input.fill('');
    await selectCastingMode(page, 'quick');
    const first = '今年学习计划如何安排？\n想兼顾工作。';
    // Simulate a webview that has committed text but has not sent the last input event.
    await input.evaluate((node, value) => { node.focus(); node.value = value; }, first);
    assert.equal(await page.inputValue('#questionInput'), '');
    await page.locator('#castBtn').tap();
    const copy = page.locator('#copyPlatePromptBtn');
    const link = page.locator('#openAiChat');
    await copy.waitFor();
    assert(await link.isHidden());
    await copy.tap();
    const prompt = await page.evaluate(() => window.lastCopied);
    assert.equal(prompt.split(first).length, 2);
    assert(prompt.indexOf(first) < prompt.indexOf('排盘数据：\n'));
    assert(!prompt.includes('请在这里填写想问的问题'));
    assert.equal(await page.inputValue('#questionInput'), first);
    assert(await page.locator('#caster.active').isVisible());
    assert.match(await page.textContent('#platePromptHint'), /已复制问题和卦盘/);
    assert.equal(await link.getAttribute('href'), 'https://chat.deepseek.com/');
    assert(await link.isVisible());
    await page.locator('.ai-handoff').screenshot({path:'test-results/entry/' + engine + '-copy-guide.png'});
    assert(await page.locator('#sharePrompt').isHidden());
    await verifyChatChoices(page, engine, prompt);
    await page.evaluate(() => { window.denyCopy = true; });
    await copy.tap();
    const fallback = page.locator('#plateCopyFallback');
    await fallback.waitFor();
    assert.equal(await fallback.inputValue(), prompt);
    assert(await link.isHidden());
    await page.evaluate(() => { window.denyCopy = false; });
    await page.locator('#newCastBtn').tap();
    const second = '下个月搬家要注意什么？';
    await input.fill(second);
    await page.locator('#castBtn').tap();
    await page.locator('#confirmOkBtn').tap();
    await page.locator('#castBtn:enabled').waitFor({state:'attached'});
    await copy.tap();
    const next = await page.evaluate(() => window.lastCopied);
    assert(next.includes(second) && !next.includes(first));

    await page.goto(new URL('?c=966866&t=' + (1760000000000).toString(36) + '.480', base).href);
    await copy.waitFor();
    assert.match(await page.textContent('#platePromptHint'), /补上问题/);
    await page.setViewportSize({width:320,height:780});
    const reading = page.locator('#localReading');
    assert.match(await reading.locator('[data-overview]').innerText(), /地雷复.*5 条动爻.*巽为风/);
    await reading.locator('summary').first().tap();
    assert.match(await reading.locator('[data-notes]').innerText(), /初爻.*回头克.*回头合/);
    await reading.locator('summary').last().tap();
    assert(await reading.locator('.plain-terms').isVisible());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await reading.locator('[data-notes]').screenshot({path:'test-results/entry/' + engine + '-line-notes.png'});
    await page.evaluate(() => {
      window.open = () => null;
      document.getElementById('retryChatApp').addEventListener('click', event => event.preventDefault());
      navigator.clipboard.writeText = undefined;
      document.execCommand = command => {
        if (command !== 'copy') return false;
        window.lastCopied = document.activeElement.value;
        return true;
      };
    });
    await page.locator('[data-chat]').first().tap();
    const shared = await page.evaluate(() => window.lastCopied);
    assert(shared.includes('请在这里填写想问的问题') && !shared.includes(first) && !shared.includes(second));
    assert.deepEqual(external, []);
    await page.locator('#expandPlate').tap();
    for (const [code, name] of [['return-combine', '回头合'], ['return-clash', '回头冲']]) {
      const tag = page.locator('#plateWrap [data-plate-rule=' + code + ']').first();
      await tag.tap();
      const fact = page.locator('#plateWrap .plate-rule-fact:visible');
      assert((await fact.innerText()).includes(name));
      await page.locator('#plateWrap .plate-rule-explainer:visible').screenshot({
        path:'test-results/entry/' + engine + '-' + code + '.png',
      });
    }
  } finally { await page.close(); }
}

async function verifySharedPlate(browser, base, engine) {
  const sender = await browser.newPage({ viewport: { width: 320, height: 740 }, timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
  const receiver = await browser.newPage({ viewport: { width: 320, height: 740 }, timezoneId: 'America/Los_Angeles', serviceWorkers: 'block' });
  try {
    await sender.addInitScript(() => {
      window.imageWords = [];
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(text, ...args) {
        window.imageWords.push(text);
        return fillText.call(this, text, ...args);
      };
      Object.defineProperty(window, 'ClipboardItem', {value: class {
        static supports(type) { return type === 'image/png'; }
        constructor(data) { this.data = data; }
        async getType(type) { return this.data[type]; }
      }});
      Object.defineProperty(navigator, 'clipboard', {value: {
        writeText: async text => { window.lastCopied = text; },
        write: async ([item]) => {
          if (window.denyImageClipboard) throw new DOMException('Denied', 'NotAllowedError');
          window.lastCopiedPng = (await item.getType('image/png')).size;
        },
      }});
      Object.defineProperty(navigator, 'canShare', {value: ({files}) => files[0].type === 'image/png'});
      Object.defineProperty(navigator, 'share', {value: async ({files}) => { window.sharedPng = files[0].size; }});
    });
    await sender.goto(base);
    const question = '这个个人项目接下来适合先做哪一步？\n希望兼顾使用体验和后续维护。';
    await sender.locator('#castQuestionInput').fill(question);
    await selectCastingMode(sender,'manual');
    for (const [index, code] of [8, 9, 7, 9, 9, 8].entries()) {
      await sender.locator(`#manualLine${index}`).selectOption(String(code));
    }
    await sender.locator('.calendar-settings summary').click();
    await sender.locator('#dayLookupDate').fill('2026-10-01');
    await sender.locator('#dayLookupTime').fill('00:17');
    await sender.locator('#manualCastBtn').click();
    await sender.locator('#copyPlateTextBtn').click();
    assert((await sender.evaluate(() => window.lastCopied)).includes('00:17 UTC+08:00'));
    const quotaBeforeCopy = await sender.locator('#castQuotaHint').textContent();
    await sender.locator('#copyPlatePromptBtn').click();
    const copiedPrompt = await sender.evaluate(() => window.lastCopied);
    assert(copiedPrompt.includes(question) && copiedPrompt.includes('00:17 UTC+08:00'));
    assert.match(copiedPrompt, /角色设定/);
    assert.match(copiedPrompt, /《增删卜易》/);
    assert.equal(await sender.locator('#castQuotaHint').textContent(), quotaBeforeCopy);
    await sender.locator('#copyPlateShareBtn').click();
    const link = new URL(await sender.evaluate(() => window.lastCopied));
    assert.equal(link.origin, 'https://liuyao.1eak.me');
    assert.deepEqual([...link.searchParams.keys()], ['c', 't']);
    assert.equal(link.searchParams.get('c'), '897998');
    assert(!decodeURIComponent(link.href).includes(question));
    await verifyPlateImageActions(sender, engine);
    const originalPlate = await sender.locator('#plateWrap').textContent();
    let aiRequests = 0;
    receiver.on('request', req => {
      if (req.url().startsWith('https://api.deepseek.com/')) aiRequests++;
    });
    await receiver.route('https://api.deepseek.com/**', route => route.abort());
    await receiver.addInitScript(() => {
      localStorage.setItem('liuyao_cast_log', '[1000,2000,3000]');
      Date.now = () => 4000;
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async () => { throw Error('Clipboard denied'); } },
      });
      Object.defineProperty(navigator, 'canShare', {value: () => false});
    });
    await receiver.goto(new URL(link.search, base).href, { waitUntil: 'load' });
    assert(await receiver.locator('#caster').isVisible());
    assert(await receiver.locator('#plateSharedNotice').isVisible());
    assert.equal(await receiver.locator('#plateWrap').textContent(), originalPlate);
    const tags = page => page.locator('.cast-result .plate-rule-tag').evaluateAll(nodes =>
      nodes.map(node => node.getAttribute('aria-label'))
    );
    assert.deepEqual(await tags(receiver), await tags(sender));
    await receiver.locator('[data-plate-view=pro]').click();
    const sharedRule = receiver.locator('#castDiagram [data-plate-rule=wandering]');
    await sharedRule.press('Enter');
    assert.match(await receiver.locator('#castDiagram .plate-rule-fact').textContent(), /泽风大过是震宫的第七卦/);
    await receiver.locator('#castDiagram .plate-rule-close').click();
    assert.equal(await sharedRule.getAttribute('aria-expanded'), 'false');
    assert(await sharedRule.evaluate(node => document.activeElement === node));
    assert.equal(await receiver.locator('#castQuestionInput').inputValue(), '');
    const quotaMessage = '10 分钟内已起 3 卦，约 10 分钟后可再起';
    assert.equal(await receiver.locator('#castQuotaHint').textContent(), quotaMessage);
    assert.equal(await receiver.locator('#castBtn .cast-quota-badge').textContent(), '余 0/3');
    assert(await receiver.locator('#castQuotaHint').evaluate(node => {
      const style = getComputedStyle(node);
      return node.getClientRects().length > 0 && node.scrollWidth <= node.clientWidth + 1 &&
        node.scrollHeight <= node.clientHeight + 1 && style.textOverflow !== 'ellipsis';
    }));
    await receiver.locator('#castBtn').click();
    assert((await receiver.locator('#toastWrap').textContent()).includes(quotaMessage));
    assert(await receiver.locator('#toastWrap').evaluate(toast=>toast.getBoundingClientRect().top > document.querySelector('.app-header').getBoundingClientRect().bottom));
    assert(await receiver.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await receiver.locator('#copyPlateShareBtn').click();
    await receiver.locator('#plateCopyFallback').waitFor();
    assert.equal(await receiver.locator('#plateCopyFallback').inputValue(), link.href);
    await receiver.locator('#copyPlatePromptBtn').click();
    await receiver.locator('#plateCopyFallback').waitFor();
    const sharedPrompt = await receiver.locator('#plateCopyFallback').inputValue();
    assert.match(sharedPrompt, /提问者的问题是：（请在这里填写想问的问题）/);
    assert(!sharedPrompt.includes(question));
    await receiver.locator('#gotoAiTabBtn').click();
    await receiver.locator('#questionInput').fill('只观察卦盘');
    await receiver.locator('#promptBtn').click();
    await receiver.locator('#readingPrompt').waitFor();
    assert.equal(await receiver.evaluate(() => localStorage.getItem('liuyao_cast_log')), '[1000,2000,3000]');
    assert.equal(aiRequests, 0);
    await receiver.reload({ waitUntil: 'load' });
    assert(await receiver.locator('#plateSharedNotice').isVisible());
    assert.equal(await receiver.locator('#questionInput').inputValue(), '');
    const staticPlate = new URL(link.search, base);
    staticPlate.searchParams.set('c', '888888');
    await receiver.goto(staticPlate.href);
    await receiver.locator('#openPlateImageBtn').click();
    const staticImage = await readPlateImage(receiver);
    assert(await receiver.locator('#plateImageIncludeQuestion').isDisabled());
    assert(await receiver.locator('#plateImageNoQuestion').isVisible());
    assert(await receiver.locator('#copyPlateImageBtn').isHidden());
    assert(await receiver.locator('#sharePlateImageBtn').isHidden());
    fs.writeFileSync(`test-results/entry/${engine}-plate-static.png`, staticImage.data);
    await receiver.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      Date.now = () => 4000 + 30 * 60 * 1000;
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    assert(await receiver.locator('#castSummary').isHidden());
    await receiver.locator('#plateImageDialog').waitFor({state: 'hidden'});
    assert.equal(await receiver.locator('#plateImagePreview').getAttribute('src'), null);
    assert.equal(await receiver.evaluate(() => localStorage.getItem('liuyao_cast_log')), '[1000,2000,3000]');
    assert.equal(aiRequests, 0);
    await receiver.goto(new URL('?c=897990&t=invalid', base).href);
    assert(await receiver.locator('#castSummary').isHidden());
    assert.equal(await receiver.locator('#plateWrap table').count(), 0);
  } finally {
    await sender.close();
    await receiver.close();
  }
}

try {for(const engine of browserEngines()) {
 const browser=await launchBrowser(engine,target);
 try {for(const width of [320,390,1280]) {
  const page=await browser.newPage({viewport:{width,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(target||server.resolvedUrls.local[0]);
  const defaultDay = await page.locator('#dayGanzhi').inputValue();
  const defaultDayLabel = await page.locator('#dayGanzhi-trigger span').textContent();
  const assertCalendarReset = async () => {
    assert.equal(await page.locator('#dayLookupDate').inputValue(), '');
    assert.equal(await page.locator('#dayLookupTime').inputValue(), '');
    assert.equal(await page.locator('#dayGanzhi').inputValue(), defaultDay);
    assert.equal(await page.locator('#dayGanzhi-trigger span').textContent(), defaultDayLabel);
    assert.equal(await page.locator('#castTimeValue').textContent(),'此刻');
  };
  const assertNoCast = async () => {
    assert.equal(await page.locator('#plateWrap table').count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('liuyao_cast_log')), null);
  };
  await page.locator('.question-heading').waitFor();
  assert(await page.locator('.casting-coins').evaluate(image => image.complete && image.naturalWidth > 0));
  assert.equal(await page.locator('#paletteBtn').getAttribute('aria-expanded'),'false');
  await page.locator('#paletteBtn').click();
  assert.equal(await page.locator('#paletteBtn').getAttribute('aria-expanded'),'true');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#paletteBtn').getAttribute('aria-expanded'),'false');
  assert.equal(await page.locator('.tabs .tab-btn').count(),2);
  assert.equal(await page.locator('.header-tools #helpFab').count(),1);
  if(width<=740){await page.locator('.learning-menu > summary').click();assert(await page.locator('#openHelpMenuBtn').isVisible());await page.keyboard.press('Escape');}
  await page.locator('[data-tab=ai]').click();
  assert(await page.locator('#interpretBtn').isVisible());
  for (const id of ['interpretBtn', 'promptBtn']) {
    await page.locator('#'+id).click();
    assert.equal(await page.locator('#readingQuestionStatus').textContent(), '请先填写想问的问题。');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'questionInput');
    assert(await page.locator('#aiSettings').isHidden());
    await assertNoCast();
  }
  await page.locator('#questionInput').fill('临时问题');
  await page.locator('#interpretBtn').click();
  assert(await page.locator('#aiSettings').isVisible());
  assert(await page.locator('#apiKeyInput').evaluate(n=>n===document.activeElement));
  await assertNoCast();
  await page.locator('#closeSettingsBtn').click();
  await page.waitForFunction(()=>document.activeElement?.id==='interpretBtn');
  await page.locator('#aiSettings').waitFor({state:'hidden'});
  if (width === 390) {
    await page.locator('#promptBtn').click();
    await page.locator('#readingPrompt').waitFor({timeout:90_000});
    assert(await page.locator('#aiSettings').isHidden());
    assert.equal(await page.locator('#plateWrap table').count(), 1);
    const text = '先做一个短期可验收的小版本。';
    await page.locator('#readingPaste').fill(text);
    await page.locator('#readingImport').click();
    await page.locator('#openJournalBtn').click();
    const saved = page.locator('.history-item');
    assert.equal(await saved.count(), 1);
    await saved.locator('.history-item-head').click();
    await page.locator('.journal-record-meta > summary').click();
    assert.match(await page.locator('.journal-record-meta').textContent(), /外部 AI 回复/);
    assert((await page.locator('#journalReading .history-turn-assistant').textContent()).includes(text));
    await page.locator('#journalBackBtn').click();
    await page.locator('#closeJournalBtn').click();
    await page.locator('#journalDialog').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('liuyao_cast_log')).length), 1);
  }
  await page.reload();
  await page.locator('[data-tab=ai]').click();assert.equal(await page.locator('#questionInput').inputValue(),'');
  await page.locator('#questionInput').fill('返回时清空');await page.goto('about:blank');await page.goBack();
  await page.locator('[data-tab=ai]').click();assert.equal(await page.locator('#questionInput').inputValue(),'');
  await page.locator('[data-tab=caster]').click();await selectCastingMode(page,'manual');
  assert.deepEqual(await page.locator('#manualLines .select-trigger span').allTextContents(), Array(6).fill('请选择'));
  assert.equal(await page.locator('.manual-preview-hint').textContent(), '选择任一爻，即可预览卦画');
  for (const index of [0, 2, 3, 4]) await page.locator(`#manualLine${index}`).selectOption(index === 0 ? '9' : '8');
  const quotaBeforeManual = await page.evaluate(() => localStorage.getItem('liuyao_cast_log'));
  await page.locator('#manualCastBtn').click();
  assert.equal(await page.locator('#manualCastStatus').textContent(), '请补选二爻、上爻。');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'manualLine1-trigger');
  assert.equal(await page.evaluate(() => localStorage.getItem('liuyao_cast_log')), quotaBeforeManual);
  for (const index of [1, 5]) await page.locator(`#manualLine${index}`).selectOption('8');
  await page.locator('.calendar-settings summary').click();
  await page.locator('#dayLookupDate').fill('2000-01-01');
  await page.locator('#dayLookupTime').fill('10:30');
  await page.locator('#manualCastBtn').click();
  const [primary, changed] = await page.locator('#castDiagram .gua-diagram-label b').allTextContents();
  await page.locator('[data-plate-view=pro]').click();
  const calendar = page.locator('#castCalendarSummary');
  assert(await calendar.isVisible());
  assert.deepEqual(await calendar.locator('dd').allTextContents(), ['己卯','丙子','戊午','丁巳','子、丑']);
  assert(await calendar.evaluate(root => {
    const band = root.getBoundingClientRect();
    return [...root.children].every(item=>{
      const box = item.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(item.querySelector('dd'));
      return getComputedStyle(item).whiteSpace === 'nowrap' &&
        range.getClientRects().length === 1 && box.right <= band.right + 1;
    });
  }));
  assert(await page.locator('.question-heading').isHidden());
  const visiblePlate = page.locator(width>=960?'#caster #castWorkbench > .workbench-plate .cast-result':'#caster .caster-box > .cast-result');
  assert(await visiblePlate.isVisible());
  assert(await page.locator(width>=960?'#caster #castWorkbench > :first-child':'.caster-box > :first-child').evaluate((node, desktop)=>node.classList.contains(desktop?'workbench-plate':'cast-result'),width>=960));
  await page.locator('[data-tab=ai]').click();
  assert.equal(await page.locator('#currentCastSummary').textContent(), `本卦 ${primary} → 变卦 ${changed}`);
  await page.locator('#questionInput').fill('刷新前的问题');
  await page.locator('#promptBtn').click();
  assert((await page.locator('#readingPrompt').inputValue()).length>100);
  const historyBefore = await page.evaluate(()=>localStorage.getItem('liuyao_interpret_history'));
  assert(historyBefore);
  await page.reload();
  await assertCalendarReset();
  assert(await page.locator('#workspaceResetNotice').isHidden());
  assert.equal(await page.locator('#plateWrap table').count(),0);
  await page.locator('.question-heading').waitFor();
  assert(await page.locator('.casting-coins').evaluate(image => image.complete && image.naturalWidth > 0));
  assert(await page.locator('#castSummary').isHidden());
  assert(await calendar.isHidden());
  assert.equal(await page.locator('#castDiagram').textContent(),'');
  await page.locator('[data-tab=ai]').click();
  assert.equal(await page.locator('#questionInput').inputValue(),'');
  assert.equal(await page.locator('#readingPrompt').inputValue(),'');
  assert(await page.locator('#currentCastStatus').isHidden());
  assert.equal(await page.evaluate(()=>localStorage.getItem('liuyao_interpret_history')),historyBefore);
  await page.locator('[data-tab=caster]').click();
  await selectCastingMode(page,'manual');
  for(let i=0;i<6;i++)await page.locator(`#manualLine${i}`).selectOption('8');
  await page.locator('.calendar-settings summary').click();
  await page.locator('#dayLookupDate').fill('2000-01-01');
  await page.locator('#dayLookupTime').fill('10:30');
  await page.locator('#manualCastBtn').click();
  await page.evaluate(()=>{
    window.testNow=Date.now; window.testTime=Date.now(); Date.now=()=>window.testTime;
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.testVisibility});
    window.testVisibility='hidden'; document.dispatchEvent(new Event('visibilitychange'));
    window.testTime+=1000; window.testVisibility='visible';document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.equal(await page.locator('#plateWrap table').count(),1);
  assert.equal(await page.locator('#dayLookupDate').inputValue(), '2000-01-01');
  assert.equal(await page.locator('#dayLookupTime').inputValue(), '10:30');
  assert(await page.locator('#workspaceResetNotice').isHidden());
  await page.evaluate(()=>{
    window.testVisibility='hidden';document.dispatchEvent(new Event('visibilitychange'));
    window.testTime+=30*60*1000;window.testVisibility='visible';document.dispatchEvent(new Event('visibilitychange'));
    Date.now=window.testNow;delete document.visibilityState;
  });
  assert.equal(await page.locator('#plateWrap table').count(),0);
  await assertCalendarReset();
  assert.equal(await page.locator('#workspaceResetNotice').textContent(), '离开已满 30 分钟，已恢复空白工作台，卦簿记录仍保留。');
  assert(await page.locator('#workspaceResetNotice').isVisible());
  assert.deepEqual(await page.locator('#manualLines .select-trigger span').allTextContents(), Array(6).fill('请选择'));
  await page.locator('.question-heading').waitFor();
  assert(await page.locator('.casting-coins').evaluate(image => image.complete && image.naturalWidth > 0));
  // Resetting the workspace must not reset cast quota; clear quota only in this test fixture.
  await page.evaluate(()=>localStorage.removeItem('liuyao_cast_log'));
  await selectCastingMode(page,'manual');
  for(let i=0;i<6;i++)await page.locator(`#manualLine${i}`).selectOption('8');
  await page.locator('#manualCastBtn').click();
  const localDate = await page.evaluate(() => {
    const today = new Date();
    return `${today.getFullYear()}年${today.getMonth() + 1}月${today.getDate()}日`;
  });
  assert((await page.locator('#castSummary [data-plate-detail=dateText]').textContent()).includes(localDate));
  await page.locator('.term-guide details').first().locator('summary').click();
  await page.locator('.term-guide p').first().waitFor({state:'visible'});
  await selectCastingMode(page,'step');
  await page.locator('#castBtn').click();await page.locator('.physics-dialog').waitFor();assert(await page.locator('#confirmOverlay').isHidden());
  await page.locator('.physics-close').click();
  await selectAppPanel(page,'basics');assert(await page.locator('#basics').isVisible());
  await selectAppPanel(page,'guide');assert(await page.locator('#guide').isVisible());
  await page.locator('[data-tab=caster]').click();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await openAppHelp(page);
  const guide = await page.locator('#onboardOverlay .onboard-step').nth(1).textContent();
  assert(guide.includes('DeepSeek 或 OpenAI 兼容接口密钥') && guide.includes('贴回核对'));
  await page.locator('#onboardCloseBtn').click();
  if(width<=740)assert(await page.locator('.learning-menu > summary').evaluate(n=>n===document.activeElement));
  await page.locator('#openJournalBtn').click();assert(await page.locator('#journalDialog').evaluate(n=>n.matches(':modal')));
  await page.locator('#closeJournalBtn').click();await page.locator('#journalDialog').waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.activeElement?.id==='openJournalBtn');
  await page.waitForTimeout(3200);
  await page.screenshot({path:`test-results/entry/${engine}-${width}.png`,animations:'disabled'});
  assert.deepEqual(errors,[]);report.push({engine,width,reset:'reload-back-short-visit-and-30-minute-return',emptyRecast:'no-confirmation',navigation:'two-primary-and-learning-menu',journal:'modal-and-focus-return',errors});
  await page.close();
 }
 await verifyPlateViews(browser, target || server.resolvedUrls.local[0], engine);
 await verifyLaunchModes(browser, target || server.resolvedUrls.local[0], engine);
 await verifyFirstPrompt(browser, target || server.resolvedUrls.local[0], engine);
 await verifySharedPlate(browser, target || server.resolvedUrls.local[0], engine);
 console.log(`${engine}: text, share links, PNG actions, clipboard fallback and full quota passed`);
 }finally{await browser.close();}
}}finally{await server?.httpServer.close();}
fs.writeFileSync(`test-results/entry/${target?'production':'local'}.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report));
