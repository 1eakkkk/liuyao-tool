import assert from 'node:assert/strict';
import fs from 'node:fs';
import {preview} from 'vite';
import {browserEngines,launchBrowser,openAppHelp} from './browser-test-launch.js';
const target=process.argv[2];
const server=target?null:await preview({preview:{port:4342,strictPort:true}});
const reports=[]; fs.mkdirSync('test-results/theme',{recursive:true});
try {
  for(const engine of browserEngines()) {
    const browser=await launchBrowser(engine,target);
    try {
      const context=await browser.newContext({viewport:{width:390,height:900},colorScheme:'dark'});
      const page=await context.newPage(), errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(target||server.resolvedUrls.local[0]);
      const openTheme=async()=>{
        await page.locator('.theme-picker > summary').scrollIntoViewIfNeeded();
        if(!await page.locator('.theme-picker').evaluate(n=>n.open))await page.locator('.theme-picker > summary').click();
        assert(await page.locator('[data-theme-choice-button]').evaluateAll(buttons=>buttons.every(button=>{
          const r=button.getBoundingClientRect();
          return r.height>=44 && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight &&
            button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
        })), 'Every theme choice must be fully inside viewport and unobscured');
      };
      const theme=()=>page.locator('html').getAttribute('data-theme');
      assert.equal(await theme(),'dark');
      assert.equal(await page.locator('[data-theme-choice-button=system]').getAttribute('aria-pressed'),'true');
      await openTheme(); await page.locator('[data-theme-choice-button=light]').click(); assert.equal(await theme(),'light');
      await page.reload(); assert.equal(await theme(),'light');
      await page.emulateMedia({colorScheme:'light'}); await page.emulateMedia({colorScheme:'dark'}); assert.equal(await theme(),'light');
      await openTheme(); await page.locator('[data-theme-choice-button=system]').click(); assert.equal(await theme(),'dark');
      await page.emulateMedia({colorScheme:'light'}); await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
      await openTheme(); await page.locator('[data-theme-choice-button=dark]').click(); await page.reload(); assert.equal(await theme(),'dark');
      await page.locator('[data-tab=ai]').click(); await page.locator('#questionInput').fill('切换主题保留问题');
      await page.locator('#toggleSettingsBtn').click();
      assert(await page.locator('#modelSelect').isHidden());
      await page.locator('#advancedSettings > summary').click();
      await page.locator('#closeSettingsBtn').click();
      await page.locator('#readingMode').selectOption('structured');
      await page.locator('#toggleSettingsBtn').click();
      assert(await page.locator('#roleSelect').isHidden()); assert(await page.locator('#effortSelect').isHidden());
      assert(await page.locator('#styleSelect').isVisible());
      await page.locator('#closeSettingsBtn').click();
      await page.locator('#readingMode').selectOption('legacy');
      await page.locator('#toggleSettingsBtn').click();
      assert(await page.locator('#roleSelect').isVisible()); assert(await page.locator('#effortSelect').isVisible());
      await page.locator('#closeSettingsBtn').click();
      for(const width of [320,390,580,1280]) {
        await page.setViewportSize({width,height:900});
        for(const mode of ['light','dark']) {
          await openTheme(); await page.locator(`[data-theme-choice-button=${mode}]`).click();
          assert.equal(await page.locator('#questionInput').inputValue(),'切换主题保留问题');
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
          assert(await page.locator('.theme-switch').isHidden());
          assert(await page.locator('.site-footer-note').evaluate(note=>{
            const css=getComputedStyle(note);
            return css.backgroundColor==='rgba(0, 0, 0, 0)' &&
              css.boxShadow==='none' && css.color===getComputedStyle(note.parentElement).color;
          }));
          await page.locator('#readingMode').selectOption('structured');
          assert(await page.locator('#readingMode-trigger span').evaluate(text=>text.scrollWidth<=text.clientWidth+1));
          await page.screenshot({path:`test-results/theme/${engine}-${width}-${mode}.png`,fullPage:true});
        }
      }
      const surface=await page.evaluate(()=>{const sample=document.createElement('div');sample.style.backgroundColor='var(--ui-surface)';document.body.append(sample);const color=getComputedStyle(sample).backgroundColor;sample.remove();return color;});
      await openAppHelp(page);
      assert.equal(await page.locator('.onboard-card').evaluate(n=>getComputedStyle(n).backgroundColor),surface,'Help uses the current dark surface');
      await page.locator('#onboardCloseBtn').click(); await page.locator('[data-tab=caster]').click();
      await page.locator('#castBtn').click();
      assert.equal(await page.locator('.physics-dialog').evaluate(n=>getComputedStyle(n).backgroundColor),surface,'Physical casting uses the current dark surface');
      await page.locator('.physics-close').click();
      assert.deepEqual(errors,[]);
      reports.push({engine,systemChanges:'passed',overrideAndPersistence:'passed',widths:[320,390,580,1280],structuredSettings:'hidden',legacySettings:'available',errors});
    }finally{await browser.close();}
  }
}finally{await server?.httpServer.close();}
fs.writeFileSync(`test-results/theme/${target?new URL(target).hostname:'local'}-report.json`,JSON.stringify(reports,null,2));
console.log(JSON.stringify(reports));
