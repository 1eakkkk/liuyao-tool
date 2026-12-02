import assert from 'node:assert/strict';
import fs from 'node:fs';
import {preview} from 'vite';
import {browserEngines,launchBrowser,openAppHelp,selectTheme} from './browser-test-launch.js';

const target=process.argv[2];
const server=target?null:await preview({preview:{port:4342,strictPort:true}});
const reports=[];
fs.mkdirSync('test-results/theme',{recursive:true});
try {
  for (const engine of browserEngines()) {
    const browser=await launchBrowser(engine,target);
    try {
      const page=await browser.newPage({viewport:{width:390,height:900},colorScheme:'dark'});
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(target||server.resolvedUrls.local[0]);
      const root=page.locator('html');
      const palette=page.locator('#paletteBtn');
      const popover=page.locator('#palettePopover');
      const theme=()=>root.getAttribute('data-theme');
      const toggle=page.locator('#themeToggle');
      const system=page.locator('[data-theme-choice-button=system]');
      const color=()=>root.evaluate(node=>getComputedStyle(node).getPropertyValue('--accent').trim().toLowerCase());
      assert.equal(await theme(),'dark');
      assert.equal(await color(),'#9ab5a8');
      for(const [name,swatch] of Object.entries({ink:'#d6d5ce',indigo:'#95b0cb',sand:'#c7b196',cinnabar:'#d69188',sage:'#9ab5a8'})) {
        await palette.click();
        assert.equal(await system.getAttribute('aria-pressed'),'true');
        await page.locator('[data-accent-choice='+name+']').click();
        assert.equal(await root.getAttribute('data-accent'),name);
        assert.equal(await color(),swatch);
        assert.equal(await palette.getAttribute('aria-expanded'),'false');
      }
      await palette.click();
      await page.locator('[data-accent-choice=indigo]').click();
      await page.reload();
      assert.equal(await root.getAttribute('data-accent'),'indigo');
      assert.equal(await root.getAttribute('data-theme-choice'),'system');
      assert(await root.evaluate(node=>/background-color\s+0?\.52s/.test(getComputedStyle(node).getPropertyValue('--theme-tr'))));
      await toggle.click();
      assert.equal(await theme(),'light');
      assert.equal(await color(),'#425970');
      assert.equal(await palette.getAttribute('aria-expanded'),'false');
      await page.reload();
      await page.emulateMedia({colorScheme:'light'});
      await page.emulateMedia({colorScheme:'dark'});
      assert.equal(await theme(),'light');
      await palette.click(); await system.click();
      assert.equal(await theme(),'dark');
      await page.emulateMedia({colorScheme:'light'});
      await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
      await toggle.click(); await page.reload();
      assert.equal(await theme(),'dark');
      await page.waitForFunction(()=>getComputedStyle(document.querySelector('.theme-glyph')).transform==='matrix(-1, 0, 0, -1, 0, 0)');
      await page.locator('[data-tab=ai]').click();
      const question=page.locator('#questionInput');
      await question.fill('切换主题保留问题');
      const mode=page.locator('#readModeTabs');
      assert.equal(await mode.locator('[aria-pressed=true]').count(),0);
      assert.equal(await mode.locator('.seg-thumb').evaluate(n=>getComputedStyle(n).opacity),'0');
      await mode.locator('[data-value=structured]').click();
      await page.waitForFunction(()=>getComputedStyle(document.querySelector('#readModeTabs .seg-thumb')).opacity==='1');
      await page.locator('#toggleSettingsBtn').click();
      assert(await page.locator('#modelTabs').isVisible());
      await page.locator('#advancedSettings > summary').click();
      assert(await page.locator('#roleSelect').isHidden());
      assert(await page.locator('#effortSelect').isHidden());
      assert(await page.locator('#styleSelect').isVisible());
      await page.locator('#closeSettingsBtn').click();
    await page.locator('#aiSettings').waitFor({state:'hidden'});
      await mode.locator('[data-value=legacy]').click();
      await page.locator('#toggleSettingsBtn').click();
      assert(await page.locator('#roleSelect').isVisible());
      assert(await page.locator('#effortSelect').isVisible());
      await page.locator('#closeSettingsBtn').click();
    await page.locator('#aiSettings').waitFor({state:'hidden'});
      for(const width of [320,390,580,960,1280]) {
        await page.setViewportSize({width,height:900});
        await palette.click();
        await page.waitForFunction(()=>getComputedStyle(document.querySelector('#palettePopover')).opacity==='1');
        const box=await popover.boundingBox();
        assert(box.x>=0 && box.x+box.width<=width+1);
        assert(await popover.locator('[data-accent-choice]').evaluateAll(buttons=>buttons.every(button=>{
          const r=button.getBoundingClientRect();
          return r.height>=42 && button.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
        })));
        await palette.press('Escape');
        assert.equal(await palette.getAttribute('aria-expanded'),'false');
        if(width>=960) {
          const radii=await page.locator('.tabs.seg-track').evaluate(track=>[
            getComputedStyle(track).borderRadius,getComputedStyle(track).paddingTop,
            getComputedStyle(track.querySelector('.tab-indicator')).borderRadius,
          ]);
          assert.deepEqual(radii,['14px','4px','10px']);
        }
        for(const appearance of ['light','dark']) {
          await selectTheme(page,appearance);
          assert.equal(await question.inputValue(),'切换主题保留问题');
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
          assert(await mode.locator('button').evaluateAll(items=>items.every(button=>button.scrollWidth<=button.clientWidth+1)));
          await page.screenshot({path:'test-results/theme/'+engine+'-'+width+'-'+appearance+'.png',fullPage:true,animations:'disabled'});
        }
      }
      const surface=await page.evaluate(()=>{
        const element=document.createElement('div');
        element.style.backgroundColor='var(--bg-surface)';
        document.body.append(element);
        const color=getComputedStyle(element).backgroundColor;
        element.remove();
        return color;
      });
      await openAppHelp(page);
      assert.equal(await page.locator('.onboard-card').evaluate(n=>getComputedStyle(n).backgroundColor),surface);
      await page.locator('#onboardCloseBtn').click();
      await page.locator('[data-tab=caster]').click();
      await page.locator('#castBtn').click();
      assert.equal(await page.locator('.physics-dialog').evaluate(n=>getComputedStyle(n).backgroundColor),surface);
      await page.locator('.physics-close').click();
      assert.deepEqual(errors,[]);
      reports.push({engine,themes:'direct-toggle and retained system choice',accents:5,widths:[320,390,580,960,1280],readingSegments:'passed',errors});
    }finally{await browser.close();}
  }
}finally{await server?.httpServer.close();}
fs.writeFileSync('test-results/theme/'+(target?new URL(target).hostname:'local')+'-report.json',JSON.stringify(reports,null,2));
console.log(JSON.stringify(reports));
