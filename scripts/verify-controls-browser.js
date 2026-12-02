import assert from 'node:assert/strict';
import fs from 'node:fs';
import {preview} from 'vite';
import {selectTheme, browserEngines,launchBrowser,selectAppPanel,selectCastingMode} from './browser-test-launch.js';
const target=process.argv[2], server=target?null:await preview({preview:{port:4343,strictPort:true}});
const reports=[];fs.mkdirSync('test-results/controls',{recursive:true});
try {
  for (const engine of browserEngines()) {
    const browser=await launchBrowser(engine,target);
    try {
      const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(target||server.resolvedUrls.local[0]);
      const modeTile=page.locator('#castModeTile');
      const primary=page.locator('#castBtn');
      await page.locator(".question-composer").evaluate(node=>Promise.all(node.getAnimations().map(animation=>animation.finished)));
      const box=await primary.boundingBox();
      const tabs=await page.locator('.tabs').boundingBox();
      assert.equal(box.height,52);
      assert(box.y+box.height<=tabs.y,'Primary action is visible above bottom navigation at 390px');
      assert.equal(await primary.locator('.cast-quota-badge').textContent(),'余 3/3');
      await page.locator('#castQuestionInput').focus();
      assert(await page.evaluate(()=>{
        const viewport=window.visualViewport;
        Object.defineProperty(viewport,'height',{configurable:true,value:innerHeight-240});
        viewport.dispatchEvent(new Event('resize'));
        const hidden=document.body.classList.contains('keyboard-open');
        delete viewport.height;
        viewport.dispatchEvent(new Event('resize'));
        return hidden && !document.body.classList.contains('keyboard-open');
      }), 'Bottom navigation yields to the keyboard and returns when it closes');
      for (const width of [320,390]) {
        await page.setViewportSize({width,height:844});
        await modeTile.tap();
        const cards = await page.locator('#castModeToggle .mode-btn').evaluateAll(nodes => nodes.map(node => {
          const {x,y,width,height} = node.getBoundingClientRect();
          return {x,y,width,height,fits:node.scrollWidth<=node.clientWidth};
        }));
        assert.equal(cards.length,4);
        assert(cards.every(card=>card.fits && card.height>=44 && Math.abs(card.height-cards[0].height)<1));
        assert(cards[0].y===cards[1].y && cards[2].y===cards[3].y && cards[0].y<cards[2].y);
        assert(cards[0].x===cards[2].x && cards[1].x===cards[3].x && cards[1].x+cards[1].width<=width);
        await modeTile.tap();
      }
      await selectCastingMode(page,'quick');
      assert.equal(await page.locator('#castPace').inputValue(),'quick');
      await modeTile.tap();
      await page.locator('[data-pace=all]').tap();
      assert.equal(await page.locator('#castPace').inputValue(),'all');
      assert.equal(await page.locator('#castModeValue').textContent(),'逐爻慢摇');
      await modeTile.press('Enter');
      await page.locator('[data-pace=step]').press('Enter');
      assert.equal(await page.locator('#castPace').inputValue(),'step');
      await modeTile.tap();await modeTile.press('Escape');
      await page.locator('#castModeToggle').waitFor({state:'hidden'});
      assert.equal(await modeTile.evaluate(n=>n===document.activeElement),true);
      await selectCastingMode(page,'manual');
      await page.locator('#manualLine0-trigger').tap();
      await page.getByRole('option',{name:/少阴/}).tap();
      for(let i=1;i<6;i++) await page.locator(`#manualLine${i}`).selectOption('8');
      await page.locator('#manualCastBtn').tap();
      assert.equal(await page.locator('#manualCastBtn .cast-quota-badge').textContent(),'余 2/3');
      await page.locator('#factCheckPanel > details > summary').tap();
      await page.locator('#factCheckTopic-trigger').tap();
      assert.equal(await page.locator('.select-menu [role=option]:focus').count(),1,'Nested labels must not steal menu focus');
      await page.keyboard.press('End'); await page.keyboard.press('Enter');
      assert((await page.locator('#factCheckResult').textContent()).length>10);
      await selectAppPanel(page,'basics');
      assert.equal(await page.locator('#basics .block-collapse').count(),5);
      assert(await page.locator('#basics').isVisible());
      await page.locator('#basics .disclosure-trigger').first().tap();
      assert.equal(await page.locator('#basics .disclosure-trigger').first().getAttribute('aria-expanded'),'true');
      await page.locator('[data-tab=ai]').tap();
      for(const width of [320,580,1280]) {
        await page.setViewportSize({width,height:900});
        for(const mode of ['light','dark']) {
          await selectTheme(page,mode);
          await page.locator('#toggleSettingsBtn').tap();
          await page.locator('#aiSettings').evaluate(sheet=>Promise.all(sheet.getAnimations().map(animation=>animation.finished)));
          await page.locator('#styleSelect-trigger').tap();
          const box=await page.locator('.select-menu').boundingBox();
          assert(box.x>=0&&box.x+box.width<=width+1&&box.y>=0&&box.y+box.height<=901);
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
          await page.screenshot({animations:'disabled',path:`test-results/controls/${engine}-${width}-${mode}-menu.png`});
          await page.keyboard.press('Escape');
          await page.locator('#closeSettingsBtn').tap();
        }
      }
      await page.setViewportSize({width:390,height:844});
      await page.locator('[data-tab=caster]').tap();await selectCastingMode(page,'step');await page.locator('#castBtn').tap();assert(await page.locator('#confirmOverlay').isHidden());
      await page.locator('.physics-inline').waitFor({state:'visible'});
      assert(await page.locator('.question-composer').isHidden());
      assert.equal(await page.locator('.physics-dialog:modal').count(),0,'Physical casting stays inline');
      await page.locator('.physics-results .is-done').first().waitFor({timeout:90000});
      assert.equal(await page.locator('.physics-throw').evaluate(n=>getComputedStyle(n).userSelect),'none');
      assert(!(await page.locator('.physics-dialog').textContent()).includes('拖动'));
      const close=await page.locator('.physics-close').boundingBox(), icon=await page.locator('.physics-close svg').boundingBox();
      await page.screenshot({animations:'disabled',path:`test-results/controls/${engine}-physical.png`});
      assert(Math.abs(close.x+close.width/2-icon.x-icon.width/2)<1);
      assert(Math.abs(close.y+close.height/2-icon.y-icon.height/2)<1);
      for (const viewport of [{width:320,height:568}, {width:844,height:390}]) {
        await page.setViewportSize(viewport);
        for (const selector of ['.physics-close', '.physics-throw']) {
          await page.locator(selector).scrollIntoViewIfNeeded();
          assert(await page.locator(selector).evaluate(button => {
            const box = button.getBoundingClientRect();
            return box.top >= 0 && box.bottom <= innerHeight + 1 &&
              button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
          }), `Casting control is reachable at ${viewport.width} × ${viewport.height}: ${selector}`);
        }
      }
      await page.setViewportSize({width:390,height:844});
      await page.emulateMedia({reducedMotion:'reduce'});
      assert.equal(await page.locator('.physics-results .is-done').count(),1);
      await page.locator('.physics-close').tap();
      assert(await page.locator('.question-composer').isVisible());
      await page.waitForFunction(()=>document.activeElement?.id==='castBtn');
      await page.emulateMedia({reducedMotion:'reduce'});await page.locator('[data-tab=ai]').tap();
      assert.equal(await page.locator('#ai').evaluate(n=>getComputedStyle(n).animationName),'none');
      assert.deepEqual(errors,[]);
      reports.push({engine,menus:'touch-and-keyboard',sizes:[320,580,1280],animation:'respects-reduced-motion',physical:'single-tap-real-simulation',errors});
    } finally {await browser.close();}
  }
} finally {await server?.httpServer.close();}
fs.writeFileSync(`test-results/controls/${target?new URL(target).hostname:'local'}-report.json`,JSON.stringify(reports,null,2));
console.log(JSON.stringify(reports));
