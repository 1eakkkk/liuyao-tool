import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { preview } from 'vite';
import { browserEngines, launchBrowser, openAppHelp, selectAppPanel, selectCastingMode } from './browser-test-launch.js';

const server = await preview({preview: {host: '127.0.0.1', port: 0, strictPort: true}});
const target = server.resolvedUrls.local[0], origin = new URL(target).origin;
const output = 'test-results/visual-audit';
const when = (1760000000000).toString(36) + '.480';
const share = codes => target + `?c=${codes}&t=${when}`;
const question = '这件事适合从哪个小步骤开始？';
const completionUrls = new Set(['https://api.deepseek.com/chat/completions', 'https://api.deepseek.com/beta/chat/completions']);
const accents = ['sage', 'ink', 'indigo', 'sand', 'cinnabar'];
const visualReplyText = '【倾向：偏有利】\n象意上更适合先做一个小步骤。第 1 爻与世爻相应，可以把手头能确认的条件列出来，再安排一次短期试做，随后根据实际结果调整。';

async function inspect(page, scopeSelector) {
  return page.evaluate(({ selector, accents }) => {
    const scope = document.querySelector(selector), width = document.documentElement.clientWidth;
    const issues = new Set(), styles = new Map();
    const text = [];
    const css = node => {
      if (!styles.has(node)) styles.set(node, getComputedStyle(node));
      return styles.get(node);
    };
    const color = value => {
      const parts = value.match(/-?(?:\d*\.)?\d+/g)?.map(Number) ?? [];
      if (value.startsWith('color(srgb ')) return [...parts.slice(0, 3).map(n => n * 255), parts[3] ?? 1];
      if (value.startsWith('rgb')) return [...parts.slice(0, 3), parts[3] ?? 1];
      return null;
    };
    const composite = (top, bottom) => top.slice(0, 3).map((value, i) => value * top[3] + bottom[i] * (1 - top[3]));
    const luminance = rgb => rgb.map(n => n / 255).map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
      .reduce((sum, n, i) => sum + n * [.2126, .7152, .0722][i], 0);
    const label = node => node.id ? '#' + node.id : node.localName + (node.classList[0] ? '.' + node.classList[0] : '');
    const visible = node => {
      const box = node.getBoundingClientRect();
      const collapsed = node.closest('details:not([open])');
      if (collapsed && collapsed !== node && !collapsed.querySelector(':scope > summary')?.contains(node)) return false;
      return box.width > 2 && box.height > 2 && css(node).visibility === 'visible' &&
        !node.closest('[inert],[hidden],.visually-hidden,[aria-hidden="true"]') && node.namespaceURI === 'http://www.w3.org/1999/xhtml';
    };
    const surfaces = new Map();
    function surface(node) {
      if (!node) return [255, 255, 255];
      if (surfaces.has(node)) return surfaces.get(node);
      const bg = color(css(node).backgroundColor);
      const result = bg?.[3] === 1 ? bg.slice(0, 3) : bg ? composite(bg, surface(node.parentElement)) : surface(node.parentElement);
      surfaces.set(node, result);
      return result;
    }
    function checkText(node, appearance, accent) {
      if (node.closest('button:disabled,input:disabled,select:disabled,textarea:disabled,[aria-disabled=true]')) return;
      const ink = color(appearance.color);
      if (!ink || !ink[3]) return;
      const opacity = Number(appearance.opacity);
      const background = surface(node);
      const fg = luminance(composite([...ink.slice(0, 3), ink[3] * opacity], background));
      const bg = luminance(background);
      const contrast = (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05);
      const size = parseFloat(appearance.fontSize);
      const large = size >= 24 || size >= 18.66 && Number(appearance.fontWeight) >= 700;
      if (contrast < (large ? 3 : 4.5)) issues.add(`contrast ${label(node)} ${contrast.toFixed(2)} (${accent})`);
    }

    if (document.documentElement.scrollWidth > width + 1) issues.add('viewport overflow');
    if (!scope) return ['missing surface ' + selector];
    const regions = scope.matches('dialog,[role=dialog]') ? [scope] :
      [scope, ...document.querySelectorAll('.app-header, footer.site-footer')];
    for (const node of regions.flatMap(region => [region, ...region.querySelectorAll('*')]).filter(visible)) {
      const style = css(node), box = node.getBoundingClientRect();
      if (node.matches('button,input:not([type=checkbox],[type=radio]),textarea,select,summary,dialog,a[href]')) {
        if (['Top', 'Right', 'Bottom', 'Left'].every(side => {
          const rgb = color(style[`border${side}Color`]);
          return style[`border${side}Style`] === 'solid' && parseFloat(style[`border${side}Width`]) > 0 &&
            rgb?.[3] >= .7 && Math.max(...rgb.slice(0, 3)) < 54;
        })) issues.add('hard dark border ' + label(node));
        if (box.left < -1 || box.right > width + 1) issues.add('control beyond viewport ' + label(node));
      }
      if (node.matches('button,summary') && node.scrollWidth > node.clientWidth + 1) issues.add('control content clips ' + label(node));
      if (node.matches('input[placeholder],textarea[placeholder]') && !node.value) text.push([node, true]);
      if ([...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim())) text.push([node, false]);
      if (node.matches('summary') && node.querySelector(':scope > .acc-plus')) {
        const icon = node.querySelector(':scope > .acc-plus');
        if ((css(icon).transform !== 'none') !== node.parentElement.open) issues.add('fold icon state ' + label(node.parentElement));
      }
      if (node.matches('summary') && node.querySelector(':scope > .journal-chevron')) {
        const icon = node.querySelector(':scope > .journal-chevron');
        if (node.querySelector('.acc-plus') || (new DOMMatrixReadOnly(css(icon).transform).a < 0) !== node.parentElement.open) {
          issues.add('journal arrow state ' + label(node.parentElement));
        }
      }
      if (node.matches('button.disclosure-trigger')) {
        const icon = node.querySelector(':scope > .acc-plus');
        const duplicate = !['none', 'normal'].includes(getComputedStyle(node, '::after').content);
        if (duplicate || !icon || (css(icon).transform !== 'none') !== (node.getAttribute('aria-expanded') === 'true')) {
          issues.add('fold icon state ' + label(node));
        }
      }
    }
    for (const row of scope.querySelectorAll('.ai-row,.prompt-actions,.plate-copy-actions,.cast-next-actions,.plate-image-actions,.plate-image-privacy,.journal-backup-actions,.confirm-actions,.onboard-actions,.day-lookup-row,.physics-footer,.history-panel,.journal-popover header,.plate-rule-row,.plate-rule-explainer-head')) {
      if (!visible(row)) continue;
      const boxes = [...row.children].filter(visible).map(node => ({node, box: node.getBoundingClientRect()}));
      for (let i = 1; i < boxes.length; i++) {
        const {node: a, box: x} = boxes[i - 1], {node: b, box: y} = boxes[i];
        const overlapY = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top);
        const overlapX = Math.min(x.right, y.right) - Math.max(x.left, y.left);
        const pair = label(a) + ' / ' + label(b);
        if (overlapX > 2 && overlapY > 2) issues.add('collision ' + pair);
        else if (a.matches('button') && b.matches('button') &&
          (overlapX > 4 && y.top - x.bottom < 7.5 || overlapY > 4 && y.left - x.right < 7.5 && x.left <= y.left)) issues.add('actions too close ' + pair);
      }
    }
    if (width <= 640 && scope.matches('dialog, [role=dialog]')) {
      const safe = scope.querySelector('.drawer-body');
      if (safe) {
        const box = safe.getBoundingClientRect();
        const remaining = Math.max(0, safe.scrollHeight - safe.clientHeight - safe.scrollTop);
        const last = [...safe.querySelectorAll('button,input,summary,textarea')].filter(visible).at(-1);
        if (parseFloat(css(safe).paddingBottom) < 24 || last && last.getBoundingClientRect().bottom - remaining > box.bottom - 21) {
          issues.add('drawer bottom clearance ' + label(scope));
        }
      } else {
        const card = scope.firstElementChild?.getBoundingClientRect();
        if (card && (card.top < 8 || card.bottom > innerHeight - 8)) issues.add('modal bottom clearance ' + label(scope));
      }
    }
    // A palette only changes color variables. Check all palettes on the same
    // mounted DOM so each state is exercised once and compared like for like.
    const root = document.documentElement, initial = root.dataset.accent;
    const immediate = document.createElement('style');
    immediate.textContent = '*, *::placeholder { transition-property: none !important; }';
    document.head.append(immediate);
    try {
      for (const accent of accents) {
        root.dataset.accent = accent;
        styles.clear();
        surfaces.clear();
        for (const [node, placeholder] of text) {
          checkText(node, placeholder ? getComputedStyle(node, '::placeholder') : css(node), accent);
        }
      }
    } finally {
      root.dataset.accent = initial;
      getComputedStyle(root).getPropertyValue('--accent');
      immediate.remove();
    }
    return [...issues];
  }, { selector: scopeSelector, accents });
}

async function drive(browser, engine, width, theme) {
  const context = await browser.newContext({
    viewport: {width, height: width > 640 ? 920 : 820}, hasTouch: width <= 640,
    colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  await context.addInitScript(theme => {
    localStorage.setItem('liuyao_onboarded', '1');
    localStorage.setItem('liuyao_theme', theme);
    localStorage.setItem('liuyao_deepseek_api_key', 'VISUAL_FIXTURE');
  }, theme);
  await context.route('**/*', route => {
    const url = route.request().url();
    if (new URL(url).origin === origin) return route.continue();
    if (!completionUrls.has(url)) return route.abort();
    const body = route.request().postDataJSON();
    if (!body.messages || body.messages.length < 3) return route.fulfill({status: 429, json: {error: {message: '模拟限流'}}});
    const chunks = [
      {choices: [{delta: {reasoning_content: '先看世应生克与第 1 爻动静。'}}]},
      {choices: [{delta: {content: visualReplyText}}]},
      {choices: [{delta: {}, finish_reason: 'stop'}], usage: {prompt_tokens: 40, completion_tokens: 30, total_tokens: 70}},
    ];
    return route.fulfill({status: 200, contentType: 'text/event-stream', body: chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'});
  });
  const page = await context.newPage(), results = [], errors = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  const prefix = `${engine}-${width}-${theme}`;
  const click = selector => page.locator(selector).click();
  const show = selector => page.locator(selector).waitFor({state: 'visible'});
  const hide = selector => page.locator(selector).waitFor({state: 'hidden'});
  const openImage = () => click('#openPlateImageBtn');
  const closeImage = async () => {
    await click('#closePlateImageBtn');
    await hide('#plateImageDialog');
  };
  async function capture(state, scope, anchor = scope) {
    await show(scope);
    await page.evaluate(() => document.fonts.ready);
    await page.locator(anchor).first().evaluate(node => node.scrollIntoView({block: 'nearest', behavior: 'instant'}));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({path: `${output}/${prefix}-${state}.png`});
    const issues = await inspect(page, scope);
    results.push({engine, width, theme, state, issues});
  }
  async function openDetails(selector) {
    await page.locator(selector).evaluateAll(details => {for (const node of details) node.open = true;});
  }
  try {
    await page.goto(target);
    assert(await page.locator('#copyPlatePromptBtn').isHidden());
    await capture('01-cast-empty', '#caster', '#castQuestionInput');
    await click('#castModeTile');
    await capture('02-cast-modes', '#caster', '#castModeToggle');
    await click('#castModeToggle [data-mode=manual]');
    await capture('03-cast-manual', '#caster', '#manualLines');
    await click('.calendar-settings > summary');
    await capture('04-cast-time', '#caster', '.time-tray');
    await selectCastingMode(page, 'all');
    await page.locator('#castQuestionInput').fill('这个个人项目接下来适合先做哪一步？\n\n我希望先把主要流程用顺，再挑一件容易验证的小改动。也想看看哪些细节值得投入、哪些可以留到以后。');
    await page.emulateMedia({reducedMotion: 'no-preference'});
    await click('#castBtn');
    await page.locator('.physics-inline .coin-face[transform^="matrix"]').first().waitFor();
    await page.locator('.physics-footer').evaluate(footer =>
      Promise.allSettled(footer.getAnimations().map(animation => animation.finished)));
    await capture('05-physical-rolling', '.physics-inline.is-rolling', '.physics-inline .physics-scene');
    await page.emulateMedia({reducedMotion: 'reduce'});
    assert(await page.locator('.manual-preview-partial, .manual-preview-complete').count() === 0);
    await page.locator('.physics-inline.is-complete .physics-review').waitFor({timeout: 90000});
    await capture('06-physical-complete', '#caster', '.physics-review > summary');
    await click('.physics-review > summary');
    await capture('07-physical-review', '#caster', '.physics-inline .physics-record');
    assert(await page.locator('#plateWrap').isHidden());
    await capture('07-simple-plate', '#caster', '.plate-view-bar');
    await click('#expandPlate');
    await capture('07-simple-detail', '#caster', '#castCalendarSummary');
    await click('[data-plate-view=pro]');
    await capture('07a-plate-share-actions', '#caster', '.plate-copy-actions');
    await openImage();
    await show('#downloadPlateImageBtn');
    await capture('07b-plate-image-preview', '#plateImageDialog', '#plateImageIncludeQuestion');
    await click('#plateImageIncludeQuestion');
    await show('#downloadPlateImageBtn');
    await capture('07c-plate-image-with-question', '#plateImageDialog', '#plateImageIncludeQuestion');
    await capture('07d-plate-image-save', '#plateImageDialog', '#openPlateImageOriginal');
    const footerFits = await page.locator('#plateImageActions').evaluate(actions => {
      const dialog = actions.closest('dialog').getBoundingClientRect();
      const download = actions.querySelector('#downloadPlateImageBtn').getBoundingClientRect();
      return download.height >= 44 && download.bottom + 12 <= Math.min(dialog.bottom, innerHeight);
    });
    assert(footerFits, 'download touch target has space below it');
    await closeImage();

    await page.goto(share('787788'));
    assert.equal(await page.locator('[data-plate-view=pro]').getAttribute('aria-pressed'), 'true');
    await show('#castSummary');
    assert.equal(await page.locator('.cast-result .plate-rules').count(), 0);
    await capture('07b-plain-plate', '#caster', '#castSummary');
    await page.goto(share('888888'));
    await capture('08-static-plate', '#caster', '#castSummary');
    assert.equal(await page.locator('#castDiagram .gua-diagram-col').count(), 1);
    const shape = page.locator('#castDiagram [data-plate-rule=six-clashes]');
    await shape.press('Enter');
    assert.equal(await page.locator('#castDiagram .plate-rule-excerpt p').textContent(), '「冲者，散也。」');
    await capture('08c-plate-shape-rule', '#caster', '#castDiagram .plate-rule-explainer');
    assert.match(await page.locator('#castDiagram .plate-rule-fact').textContent(), /三组对应地支全部相冲/);
    await shape.click();
    assert.equal(await shape.getAttribute('aria-expanded'), 'false');
    await openImage();
    await show('#downloadPlateImageBtn');
    await capture('08a-plate-image-static', '#plateImageDialog', '#plateImageIncludeQuestion');
    await closeImage();
    await page.evaluate(() => {
      const prototype = HTMLCanvasElement.prototype;
      window.originalPngEncoder = prototype.toBlob;
      prototype.toBlob = callback => callback(null);
    });
    await openImage();
    await show('#retryPlateImageBtn');
    await capture('08b-plate-image-encode-error', '#plateImageDialog', '#retryPlateImageBtn');
    await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = window.originalPngEncoder; });
    await click('#retryPlateImageBtn');
    await show('#downloadPlateImageBtn');
    await closeImage();
    await page.goto(share('698786'));
    await openDetails('#plateWrap .term-guide details, #castSummary .plate-calendar');
    await capture('09-moving-plate', '#caster', '#castSummary');
    assert.equal(await page.locator('#castDiagram .gua-diagram-col').count(), 2);
    await capture('10-plate-terms', '#caster', '#plateWrap .term-guide');
    if (width < 960) {
      assert(await page.locator('#castDiagram').evaluate(chart => [...chart.querySelectorAll('.gua-diagram-col')].every(column => {
        const box = column.getBoundingClientRect();
        const line = column.querySelector('.gd-bar').getBoundingClientRect();
        return line.width >= 60 && Math.abs(line.left + line.width / 2 - box.left - box.width / 2) < 1;
      })), 'mobile hexagram lines are wide and centered below their names');
      assert(await page.locator('#plateWrap .term-guide').evaluate(group =>
        [...group.querySelectorAll('details p')].every(text => text.getBoundingClientRect().width >= group.clientWidth - 24)
      ), 'expanded term descriptions use the full plate width');
    }
    await capture('11-plate-calendar', '#caster', '#castSummary .plate-calendar > summary');
    const monthClash = page.getByRole('button', { name: '第 2 爻 月破', exact: true });
    const returnControl = page.getByRole('button', { name: '第 2 爻 回头克', exact: true });
    await page.getByRole('button', { name: '第 1 爻 伏生飞', exact: true }).click();
    assert.equal(await page.locator('#plateWrap .plate-rule-excerpt p').textContent(), '「伏去生飞名泄气」');
    assert.match(await page.locator('#plateWrap .plate-rule-source').textContent(), /《增删卜易》.*飞伏神章/);
    await monthClash.click();
    assert.equal(await page.locator('#plateWrap .plate-rule-excerpt p').textContent(), '「月建沖之爲月破逐月之破日是也。」');
    assert(await page.locator('#plateWrap .plate-rule-excerpt').evaluate(node =>
      node.previousElementSibling.matches('.plate-rule-copy') &&
      node.nextElementSibling.href === node.cite
    ));
    await capture('11a-plate-line-rule', '#caster', '#plateWrap .plate-rule-explainer');
    assert.match(await page.locator('#plateWrap .plate-rule-fact').textContent(), /第 2 爻辰土与戌月建相冲/);
    await returnControl.press('Space');
    assert.equal(await monthClash.getAttribute('aria-expanded'), 'false');
    assert.equal(await returnControl.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('.cast-result .plate-rule-expander.open').count(), 1);
    await capture('11b-plate-rule-switched', '#caster', '#plateWrap .plate-rule-explainer');
    await click('#plateWrap .plate-rule-close');
    assert(await returnControl.evaluate(node => document.activeElement === node));
    const expectedTags = await page.locator('.cast-result .plate-rule-tag').evaluateAll(tags =>
      tags.map(tag => tag.getAttribute('aria-label'))
    );

    await click('#tabbtn-ai');
    await click('#interpretBtn');
    await show('#readingQuestionStatus');
    await capture('12-ai-missing-question', '#ai', '#readingQuestionStatus');
    await click('#openSettingsBtn');
    await click('#advancedSettings > summary');
    await capture('12a-settings-advanced', '#aiSettings', '#roleSelect');
    await click('#closeSettingsBtn');
    await hide('#aiSettings');
    await page.locator('#questionInput').fill(question);
    await page.locator('#interpretBtn').scrollIntoViewIfNeeded();
    await click('#interpretBtn');
    await show('#readingTurns .convo-feedback');
    await page.locator('#interpretBtn:not([disabled])').waitFor();
    await capture('13-ai-rate-limit', '#ai', '#readingStatus');
    await click('#readingClear');

    await click('#promptBtn');
    await capture('14-ai-export', '#ai', '#readingExportArea label[for=readingPrompt]');
    await capture('15-ai-paste', '#ai', '#readingImport');
    assert((await page.locator('#readingPrompt').inputValue()).includes('【盘面格局与局部规则'));
    assert(await page.locator('#readingPrompt').evaluate(field => {
      const style = getComputedStyle(field);
      return field.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) >= 4 * parseFloat(style.lineHeight);
    }), 'prompt field has room for at least four lines');
    await page.locator('#readingPaste').fill(visualReplyText);
    await click('#readingImport');
    await show('.reading-conclusion');
    await show('.reading-direction-pill');
    await capture('16a-ai-reading', '#ai', '.reading-conclusion');
    await openDetails('#readingRegistration');
    await capture('16-ai-registration', '#ai', '#readingRegistration > summary');
    if (width >= 960) {
      const cited = page.locator('.reading-line-chip[data-line="1"]').first();
      await cited.press('Enter');
      assert.equal(await cited.getAttribute('aria-pressed'), 'true');
      await returnControl.click();
      await page.locator('#plateWrap .plate-rule-close').press('Escape');
      assert.equal(await returnControl.getAttribute('aria-expanded'), 'false');
      assert(await returnControl.evaluate(node => document.activeElement === node));
      assert.equal(await cited.getAttribute('aria-pressed'), 'true', 'closing the rule leaves the reading reference pinned');
      assert.equal(await page.locator('.workbench-plate tbody > tr.is-linked-highlight td').first().textContent(), '1爻');
      await cited.press('Escape');
      assert.equal(await cited.getAttribute('aria-pressed'), 'false');
    }
    if (width < 960) {
      await page.locator('.reading-line-chip[data-line="1"]').first().click();
      assert.equal(await page.locator('#plateWrap .plate-card:focus .plate-card-pos').textContent(), '1爻');
      await click('#tabbtn-ai');
    }
    await capture('17-ai-followup', '#ai', '#readingFollowArea');
    await page.locator('#readingFollow').fill('试做时应该先观察什么？');
    await click('#readingFollowApi');
    await show('#readingTurns article:nth-child(2)');
    await capture('18-ai-followup-result', '#ai', '#readingTurns article:nth-child(2) h3');

    await click('#openJournalBtn');
    await show('.history-item-head');
    const originalHistory = await page.evaluate(() => {
      const key = 'liuyao_interpret_history';
      const before = localStorage.getItem(key);
      const records = JSON.parse(before);
      const sameDay = records[0].ts;
      const examples = [
        '要不要把每周计划集中在一个晚上做完？',
        '家附近有两条通勤路线，接下来适合先试哪条？',
        '这个月的复习节奏怎么安排比较合适？',
        '我想把手头几件总是拖着的事先做完，能从哪里着手？',
        '接下来两周，怎样把刚开始的小项目稳稳推进？',
      ];
      localStorage.setItem(key, JSON.stringify([...records, ...examples.map((question, i) => ({
        ...records[0], id:`journal-visual-${i}`, ts:sameDay-i-1,
        question, turns:[{role:'user', text:question}, ...records[0].turns.slice(1)],
      }))]));
      document.getElementById('aiHistorySearch').dispatchEvent(new Event('input'));
      return before;
    });
    await capture('19a-journal-list', '#journalDialog', '.history-item-head');
    await page.evaluate(before => {
      localStorage.setItem('liuyao_interpret_history', before);
      document.getElementById('aiHistorySearch').dispatchEvent(new Event('input'));
    }, originalHistory);
    await page.locator('.history-item-head').first().click();
    await capture('19-journal-record', '#journalDialog', '.history-turn-assistant');
    assert(await page.locator('.history-line-mention').first().evaluate(button =>
      button.getBoundingClientRect().height < 44 &&
      button.getBoundingClientRect().height <= parseFloat(getComputedStyle(button.closest('.journal-prose')).lineHeight) + 1));
    assert.equal(await page.locator('#journalReading .journal-question').count(), 1);
    assert.equal(await page.locator('#journalDialog .plate-rules').count(), 0);
    const mention = page.locator('#journalReading .history-line-mention').first();
    await mention.click();
    await show('#journalLinePeek');
    await page.locator('#journalDialog').evaluate(dialog => {
      const cancel = new Event('cancel', {cancelable:true});
      if (dialog.dispatchEvent(cancel)) throw Error('Journal did not prevent an open peek from closing the modal');
    });
    assert(await page.locator('#journalLinePeek').isHidden());
    assert(await mention.evaluate(node => document.activeElement === node));
    assert(await page.locator('#journalDialog').isVisible());
    await mention.click();
    assert(await page.locator('#journalLinePeek').evaluate(peek =>
      peek.getBoundingClientRect().top >= document.getElementById('journalTabs').getBoundingClientRect().bottom - 1));
    await capture('19c-journal-line-peek', '#journalDialog', '#journalSeePlate');
    if (await page.locator('#journalLinePeek').isHidden()) await mention.click();
    await click('#journalSeePlate');
    assert.equal(await page.locator('#journalTabPlate').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#journalPlate [data-history-line="1"].is-linked-highlight').count(), 1);
    await capture('19d-journal-plate', '#journalDialog', '#journalPlate [data-history-line="1"]');
    await click('#journalExpandPlate');
    assert.equal(await page.locator('#journalExpandPlate').getAttribute('aria-pressed'), 'true');
    await capture('19e-journal-plate-expanded', '#journalDialog', '#journalExpandPlate');
    await click('#journalExpandPlate');
    const historyRule = page.locator('#journalDialog').getByRole('button', { name: '第 2 爻 月破', exact: true });
    if (width <= 640) await historyRule.tap();
    else await historyRule.click();
    assert.deepEqual(await page.locator('#journalDialog .plate-rule-tag').evaluateAll(tags =>
      tags.map(tag => tag.getAttribute('aria-label'))
    ), expectedTags);
    await capture('19b-journal-plate-rule', '#journalDialog', '#journalDialog .plate-rule-explainer');
    assert.match(await page.locator('#journalDialog .plate-rule-excerpt p').textContent(), /月建沖之爲月破/);
    await page.keyboard.press('Escape');
    assert(await page.locator('#journalDialog').isVisible());
    assert(await historyRule.evaluate(node => document.activeElement === node));
    assert.equal(await historyRule.getAttribute('aria-expanded'), 'false');
    await click('#journalTabReview');
    await capture('21-journal-registration', '#journalDialog', '[data-feedback="outcome"]');
    await click('#journalBackBtn');
    await click('#journalBackupBtn');
    await openDetails('#journalBackupCrypto');
    await capture('20-journal-tools', '#journalDialog', '#chooseJournalBackupBtn');
    await click('#journalBackBtn');
    await page.locator('.history-item-head').first().click();
    await click('#journalMoreBtn');
    await click('.history-item-del');
    await capture('22-journal-delete', '#confirmOverlay', '#confirmCancelBtn');
    await click('#confirmOkBtn');
    await show('#historyEmpty');
    await capture('23-journal-empty', '#journalDialog', '#historyEmpty');
    assert(await page.locator('#aiHistorySearch, #clearHistoryBtn').evaluateAll(nodes => nodes.every(node => !node.getClientRects().length)));
    await click('#closeJournalBtn');
    await hide('#journalDialog');

    await click('#openSettingsBtn');
    await capture('24-settings-default', '#aiSettings', '#providerTabs');
    await click('#providerTabs [data-value=custom]');
    await show('#providerDraftStatus');
    await capture('25-settings-custom', '#aiSettings', '#providerBaseUrl');
    await capture('26-settings-actions', '#aiSettings', '#saveProviderBtn');
    await click('#closeSettingsBtn');
    await hide('#aiSettings');
    await click('.learning-menu > summary');
    await capture('27-learn-menu', '.panel.active', '.learning-nav');
    await selectAppPanel(page, 'basics');
    await capture('28-learn-basics', '#basics', '#basics h2');
    await page.locator('#basics .disclosure-trigger').evaluateAll(buttons => buttons.forEach(button => button.click()));
    await capture('29-learn-basics-expanded', '#basics', '#basics .disclosure-trigger');
    assert(await page.locator('#baguaGrid').evaluate(grid =>
      new Set([...grid.children].map(card => card.offsetTop)).size === (innerWidth <= 640 ? 4 : 2)
    ));
    await click('#wuxingSvg .wx-node[data-el=木]');
    assert(await page.locator('#wxInfo').textContent().then(value => value.includes('木')));
    assert(await page.locator('#wuxingSvg').evaluate(svg =>
      svg.clientWidth <= 268 && [...svg.querySelectorAll('.wx-arrow.hl')].length === 4 &&
      getComputedStyle(svg.querySelector('.wx-arrow')).fill === 'none' &&
      getComputedStyle(svg.querySelector('.wx-node.active')).outlineStyle === 'none'
    ));
    await capture('29b-learn-wuxing', '#basics', '#wuxingSvg');
    await selectAppPanel(page, 'guide');
    await capture('30-learn-guide', '#guide', '#guide h2');
    await page.locator('#guide .disclosure-trigger').evaluateAll(buttons => buttons.forEach(button => button.click()));
    await capture('31-learn-guide-expanded', '#guide', '#guide .disclosure-trigger');
    await openAppHelp(page);
    await capture('32-help', '#onboardOverlay', '#onboardCloseBtn');
    assert.equal(await page.locator('#onboardVerification').evaluate(node => node.open), false);
    await click('#onboardVerification > summary');
    assert.match(await page.locator('#onboardVerification').textContent(), /八宫纳甲.*1,200.*模型/s);
    await capture('32a-help-verification', '#onboardOverlay', '#onboardVerification > summary');
    await openDetails('#onboardScroll details');
    await capture('32b-help-expanded', '#onboardOverlay', '#onboardCloseBtn');
    await click('#onboardCloseBtn');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await capture('33-footer', 'footer.site-footer', '.source-link');
    assert(await page.locator('.app-header').evaluate(header =>
      getComputedStyle(header).backgroundColor === getComputedStyle(document.body).backgroundColor &&
      Math.abs(header.getBoundingClientRect().top) < 1
    ), 'the sticky header masks the scrolled page with the canvas color');
    if (width < 960) {
      assert(await page.locator('.site-footer').evaluate(footer => {
        const link = footer.querySelector('.source-link').getBoundingClientRect();
        const note = footer.querySelector('.site-footer-note').getBoundingClientRect();
        const dock = document.querySelector('.topbar .tabs').getBoundingClientRect();
        return link.height >= 44 && link.bottom + 18 <= dock.top && link.left - note.right >= 8 &&
          Math.abs(link.top + link.height / 2 - note.top - note.height / 2) < 1;
      }), 'mobile footer is aligned and clear of the dock');
    }
    await selectAppPanel(page, 'ai');
    await context.setOffline(true);
    await page.waitForFunction(() => navigator.onLine === false);
    await click('#interpretBtn');
    await capture('34-pwa-offline-ai', '#ai', '#aiStatus');
    await click('#openSettingsBtn');
    await click('#testProviderBtn');
    await capture('35-pwa-offline-settings', '#aiSettings', '#providerFeedback');
    await click('#closeSettingsBtn');
    await hide('#aiSettings');
    await context.setOffline(false);
    await page.locator('#pwaUpdate').evaluate(node => {
      node.querySelector('#pwaUpdateMessage').textContent = '新版已就绪，关闭后重新打开即可更新。';
      node.hidden = false;
    });
    await capture('36-pwa-update', '#pwaUpdate', '#pwaRefreshBtn');
    assert.deepEqual(errors, []);
  } catch (error) {
    results.push({engine, width, theme, state: 'flow interrupted', issues: [String(error)], lastCompleted: results.at(-1)?.state});
    console.log(prefix, 'interrupted after', results.at(-1).lastCompleted, String(error).split('\n')[0]);
    await page.screenshot({path: `${output}/${prefix}-interrupted.png`});
  } finally { await context.close(); }
  return results;
}

await fs.mkdir(output, {recursive: true});
const report = [];
const full = process.argv.includes('--full');
const widths = !full && process.env.VISUAL_WIDTH ? [Number(process.env.VISUAL_WIDTH)] : [1440, 390, 320];
const themes = !full && process.env.VISUAL_THEME ? [process.env.VISUAL_THEME] : ['light', 'dark'];
const engines = full ? ['chromium', 'webkit'] : browserEngines();
try {
  for (const engine of engines) {
    const browser = await launchBrowser(engine, target);
    try {
      for (const theme of themes) {
        const completed = await Promise.all(widths.map(width => drive(browser, engine, width, theme)));
        report.push(...completed.flat());
        console.log(engine, theme, completed.map(states => states.length).join('/'), 'states inspected');
      }
    } finally { await browser.close(); }
  }
} finally { await new Promise(resolve => server.httpServer.close(resolve)); }
const failures = report.filter(state => state.issues.length);
await fs.writeFile(`${output}/report.json`, JSON.stringify({states: report.length, accents, failures, report}, null, 2));
console.log(`${report.length} captured states, ${failures.length} states flagged. ${output}/report.json`);
if (failures.length) process.exitCode = 1;
if (full && !failures.length) {
  const required = ['01-cast-empty', '08b-plate-image-encode-error', '12-ai-missing-question',
    '13-ai-rate-limit', '16a-ai-reading', '19-journal-record', '19e-journal-plate-expanded',
    '23-journal-empty', '26-settings-actions', '32b-help-expanded', '33-footer', '35-pwa-offline-settings'];
  const states = new Set([...required, ...report.map(row => row.state)]);
  for (const engine of engines) for (const width of widths) for (const theme of themes) {
    const captured = report.filter(r => r.engine === engine && r.width === width && r.theme === theme);
    assert.deepEqual(captured.map(r => r.state).sort(), [...states].sort(), `Incomplete coverage: ${engine} ${width} ${theme}`);
  }
}
