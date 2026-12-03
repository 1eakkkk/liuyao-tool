
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { browserEngines, launchBrowser, openAppHelp, selectAppPanel } from './browser-test-launch.js';

const server = process.argv[2] ? null : await preview({preview:{port:4375, strictPort:true}});
const url = process.argv[2] || server.resolvedUrls.local[0];

async function waitForMotion(page, selector, property) {
  await page.waitForFunction(([selector, property]) => {
    const target = document.querySelector(selector);
    return target?.getAnimations().some(animation =>
      animation.transitionProperty === property && animation.playState === 'running');
  }, [selector, property]);
}

async function drawer(page, trigger, id) {
  const sheet = page.locator(id);
  await page.locator(trigger).click();
  await waitForMotion(page, id, 'transform');
  await page.waitForFunction(id => getComputedStyle(document.querySelector(id), '::backdrop').opacity === '1', id);
  await page.keyboard.press('Escape');
  await waitForMotion(page, id, 'transform');
  assert(await sheet.evaluate(dialog => dialog.open && !dialog.classList.contains('sheet-visible')));
  await page.waitForFunction(id => {
    const sheet = document.querySelector(id);
    const opacity = Number(getComputedStyle(sheet, '::backdrop').opacity);
    return sheet.open && opacity > 0 && opacity < 1;
  }, id);
  await sheet.waitFor({state:'hidden'});
  await page.waitForFunction(trigger => document.activeElement.matches(trigger), trigger);
}

try {
  for (const engine of browserEngines()) {
    const browser = await launchBrowser(engine, url);
    try {
      for (const width of [1280,390,320]) {
        const page = await browser.newPage({viewport:{width, height:900}});
        page.setDefaultTimeout(8000);
        await page.addInitScript(() => {
          Object.defineProperty(navigator, 'clipboard', {value:{writeText:async () => {}}});
        });
        await page.goto(url);
        await drawer(page, '#openSettingsBtn', '#aiSettings');
        await drawer(page, '#openJournalBtn', '#journalDialog');

        const fold = '.mode-settings > .accordion-expand';
        await page.locator('#castModeTile').click();
        await waitForMotion(page, fold, 'grid-template-rows');
        await page.locator(fold + '.is-settled').waitFor();
        await page.locator('#castModeTile').click();
        await waitForMotion(page, fold, 'grid-template-rows');
        assert(await page.locator(fold).evaluate(node => node.inert));
        await page.waitForFunction(fold => getComputedStyle(document.querySelector(fold)).gridTemplateRows === '0px', fold);

        const palette = page.locator('#palettePopover');
        const originalPalette = await palette.elementHandle();
        await page.locator('#paletteBtn').click();
        await waitForMotion(page, '#palettePopover', 'transform');
        await palette.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
        await page.locator('[data-accent-choice=indigo]').click();
        await waitForMotion(page, '#palettePopover', 'transform');
        assert(await originalPalette.evaluate(element => element === document.getElementById('palettePopover') && element.inert));

        await page.locator('#themeToggle').click();
        await waitForMotion(page, 'body', 'background-color');
        assert(await page.locator('.theme-glyph').evaluate(element => {
          const style = getComputedStyle(element);
          const durations = getComputedStyle(document.body).transitionDuration.split(', ');
          return style.transitionDuration === '0.52s' && durations.every(duration => duration === '0.52s');
        }));

        await selectAppPanel(page, 'ai');
        await page.locator('#openSettingsBtn').click();
        await page.locator('#advancedSettings > summary').click();
        await page.waitForFunction(() => getComputedStyle(document.querySelector('#readModeTabs .seg-thumb')).opacity === '1');
        const thumb = await page.locator('#readModeTabs > .seg-thumb').elementHandle();
        await page.locator('#readModeTabs [data-value=legacy]').click();
        await waitForMotion(page, '#readModeTabs > .seg-thumb', 'transform');
        await page.locator('#readModeTabs [data-value=structured]').click();
        await waitForMotion(page, '#readModeTabs > .seg-thumb', 'transform');
        assert(await thumb.evaluate(element => element === document.querySelector('#readModeTabs > .seg-thumb')));

        await page.locator('#closeSettingsBtn').click();
        await page.locator('#aiSettings').waitFor({state:'hidden'});
        await openAppHelp(page);
        await page.locator('.casting-help > summary').first().click();
        await waitForMotion(page, '.casting-help > .accordion-expand', 'grid-template-rows');
        await page.locator('#onboardCloseBtn').click();

        await page.goto(url + '?c=698786&t=' + (1760000000000).toString(36) + '.480');
        await page.locator('#plateWrap table').waitFor({state:'attached'});
        const columns = await page.locator('#castDiagram .gua-diagram-col').evaluateAll(nodes =>
          nodes.map(column => [...column.querySelectorAll('.gd-bar')].map(bar => {
            const style = getComputedStyle(bar);
            return [style.animationName, parseFloat(style.animationDelay)];
          }))
        );
        assert.equal(columns.length, 2);
        for (const column of columns) {
          assert(column.every(([name, delay], index) => name === 'strokeDraw' && delay === [0.34,0.28,0.22,0.16,0.1,0.04][index]));
        }
        const toast = await page.locator('#toastWrap .toast-pill').elementHandle();
        await page.locator('#copyPlateTextBtn').click();
        await waitForMotion(page, '.toast-pill', 'transform');
        await page.locator('#copyPlateShareBtn').click();
        assert(await toast.evaluate(element => element === document.querySelector('.toast-pill') &&
          element.classList.contains('show') && element.textContent.includes('分享链接')));
        await page.close();
        console.log(engine, width, 'motion checks passed');
      }

      const page = await browser.newPage({reducedMotion:'reduce'});
      await page.goto(url);
      await page.locator('#openSettingsBtn').click();
      assert(await page.locator('#aiSettings').evaluate(node => node.open));
      const closedImmediately = await page.locator('#closeSettingsBtn').evaluate(button => {
        button.click();
        return !document.getElementById('aiSettings').open;
      });
      assert(closedImmediately, 'Reduced motion skips the sheet exit delay');
      await page.close();
    } finally { await browser.close(); }
  }
} finally {
  if (server) await new Promise(resolve => server.httpServer.close(resolve));
}
