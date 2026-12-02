import fs from 'node:fs';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import {browserEngines,launchBrowser, selectCastingMode } from './browser-test-launch.js';
import { createReadingSession, serializeReadingSession } from '../src/ai/output/session.js';

const target = process.argv[2];
const server = target ? null : await preview({ preview: { port: 4341, strictPort: true } });
const base = target || server.resolvedUrls.local[0];
const canonical = JSON.parse(fs.readFileSync('experiments/phase7/fixtures/compat-1.json', 'utf8'));
canonical.question.text = '旧问题：如何安排读书计划？';
const saved = serializeReadingSession(createReadingSession(canonical, {style:'deep',custom:''}), canonical.question.text);
const reports = [];
fs.mkdirSync('test-results/usability', {recursive:true});
try {
  for (const engine of browserEngines()) {
    const browser = await launchBrowser(engine,target);
    try {
      const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
      const errors=[], requests=[];
      page.on('pageerror', e => errors.push(e.message));
      await page.route('https://api.deepseek.com/**', route => { requests.push(route.request().url()); return route.abort(); });
      await page.goto(base, {waitUntil:'domcontentloaded',timeout:60000});
      assert(await page.locator('#caster').isVisible());
      assert(await page.locator('#onboardOverlay').isHidden());
      const action = await page.locator('#castBtn').boundingBox();
      assert(action.y + action.height < 760, 'Casting action belongs in the first screen');
      await page.evaluate(saved => {
        localStorage.setItem('liuyao_structured_reading_v1', saved);
        localStorage.setItem('liuyao_reply_style','deep');
      }, saved);
      await page.reload();
      assert.equal(await page.locator('#plateWrap table').count(),0);
      await selectCastingMode(page,'manual');
      for(let i=0;i<6;i++)await page.locator(`#manualLine${i}`).selectOption(String(canonical.lines[i].yin_yang==='yang'?(canonical.lines[i].moving?9:7):(canonical.lines[i].moving?6:8)));
      await page.locator('#manualCastBtn').click();
      await selectCastingMode(page,'step');
      for (const width of [320,390,580,768,1024,1280]) {
        await page.setViewportSize({width,height:844});
        const layout = await page.locator('#plateWrap').evaluate(node => {
          const rect=node.getBoundingClientRect();
          return {display:getComputedStyle(node).display, overflow:document.documentElement.scrollWidth > innerWidth+1,
            rows:[...node.children].filter(n=>n.getBoundingClientRect().height>0).map(n=>({cls:n.className,width:n.getBoundingClientRect().width,y:n.getBoundingClientRect().y})),width:rect.width};
        });
        assert.equal(layout.display,'block'); assert.equal(layout.overflow,false);
        for (const row of layout.rows) assert(row.width >= layout.width*.9, `${engine} ${width}: squeezed ${row.cls}`);
        await page.screenshot({path:`test-results/usability/${engine}-${width}-restored.png`,fullPage:true});
      }
      await page.setViewportSize({width:390,height:844});
      assert.equal(await page.locator('#questionInput').inputValue(),'');
      await page.locator('[data-tab=ai]').click();
      await page.locator('#questionInput').fill(canonical.question.text);
      await page.locator('[data-tab=caster]').click();
      await selectCastingMode(page,'all');
      await page.locator('#castBtn').click();
      await page.locator('#confirmCancelBtn').click();
      assert.equal(await page.locator('#questionInput').inputValue(),canonical.question.text);
      await page.locator('#castBtn').click(); await page.locator('#confirmOkBtn').click();
      await page.locator('.physics-inline').waitFor({state:'visible'});
      assert(await page.locator('.question-composer').isHidden());
      await page.locator('.physics-close').click();
      assert(await page.locator('.question-composer').isVisible());
      assert.equal(await page.locator('#questionInput').inputValue(),canonical.question.text,'Cancelling physical casting preserves the question');
      await page.locator('#castBtn').click(); await page.locator('#confirmOkBtn').click();
      // Real CANNON world and real animation frames, without stubbing the result.
      const started=Date.now();
      await page.locator('.physics-inline.is-complete').waitFor({timeout:240000});
      const castMs=Date.now()-started;
      const review = page.locator('.physics-inline.is-complete .physics-review');
      assert.equal(await review.evaluate(node=>node.open), false);
      assert(await review.locator('.physics-body').isHidden());
      assert(await page.locator('.physics-throw').isHidden());
      await review.locator('summary').click();
      assert(await review.locator('.physics-body').isVisible());
      await review.locator('summary').click();
      const plate = await page.locator('#plateWrap').textContent();
      const quota = await page.evaluate(()=>localStorage.getItem('liuyao_cast_log'));
      await page.locator('#newCastBtn').click();
      assert(await page.locator('.question-composer').isVisible());
      assert.equal(await page.evaluate(()=>document.activeElement.id),'castQuestionInput');
      assert.equal(await page.locator('#plateWrap').textContent(),plate);
      assert.equal(await page.evaluate(()=>localStorage.getItem('liuyao_cast_log')),quota);
      await page.locator('#gotoAiTabBtn').click();
      assert.equal(await page.locator('#questionInput').inputValue(),'','Successful new cast clears old question');
      assert(await page.locator('#ai').isVisible(),'Completed cast CTA opens AI interpretation');
      assert.equal(await page.evaluate(()=>localStorage.getItem('liuyao_structured_reading_v1')),null);
      await page.locator('[data-tab="ai"]').click();
      await page.locator('#questionInput').fill('请给两项建议，关于学习计划，不预测。');
      await page.locator('#readingMode').selectOption('structured');
      await page.locator('#promptBtn').click();
      await page.locator('#readingPrompt').waitFor();
      assert(await page.locator('#confirmOverlay').isHidden(),'Fresh cast does not repeat the changed-question confirmation');
      assert(/700\s*–\s*800\s*字/.test(await page.locator('#readingPrompt').inputValue()),'Deep response preference must be included in the exported prompt');
      assert(await page.locator('#roleSelect').isDisabled()); assert(await page.locator('#effortSelect').isDisabled());
      assert(!(await page.locator('#styleSelect').isDisabled()));
      await page.locator('[data-tab=caster]').click();
      await selectCastingMode(page,'quick');
      await page.locator('#castBtn').click();
      await page.locator('#confirmOkBtn').click();
      await page.locator('.physics-quick .physics-close').click();
      await page.locator('.physics-quick').waitFor({state:'detached'});
      assert.equal(await page.locator('#plateWrap').textContent(),plate,'Cancelling quick casting retains the previous plate');
      assert.equal(await page.evaluate(()=>localStorage.getItem('liuyao_cast_log')),quota,'Cancelling quick casting does not count against the quota');
      await page.evaluate(()=>{
        const step=window.CANNON.World.prototype.step;
        window.quickPhysicsSteps=0;
        window.CANNON.World.prototype.step=function(...args){window.quickPhysicsSteps++;return step.apply(this,args);};
      });
      await page.locator('#castBtn').click();
      await page.locator('#confirmOkBtn').click();
      await page.locator('.physics-quick').waitFor();
      const quickStarted=Date.now();
      assert.equal(await page.locator('.physics-scene').count(),0,'Quick casting uses its compact progress display');
      await page.locator('.physics-quick').waitFor({state:'detached',timeout:30000});
      const quickMs=Date.now()-quickStarted;
      assert.equal(await page.locator('#plateWrap tbody tr').count(),6);
      assert((await page.evaluate(()=>window.quickPhysicsSteps))>0,'Quick casting advances the real Cannon world');
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('liuyao_cast_log')).length),JSON.parse(quota).length+1);
      await page.setViewportSize({width:1280,height:844});
      await page.locator('#castWorkbench #readingWorkspace').waitFor();
      await page.locator('#newCastBtn').click();
      assert.equal(await page.locator('#castPace').inputValue(),'quick');
      assert.deepEqual(requests,[]); assert.deepEqual(errors,[]);
      reports.push({engine,restoredWidths:[320,390,580,768,1024,1280],cancel:'preserved',newCast:'question-cleared',physicalSimulation:'real',castMs,quickMs,exportStyle:'deep',paidRequests:0,errors});
    } finally { await browser.close(); }
  }
} finally { await server?.httpServer.close(); }
fs.writeFileSync(`test-results/usability/${target ? new URL(target).hostname : 'local'}-report.json`,JSON.stringify(reports,null,2));
console.log(JSON.stringify(reports));
