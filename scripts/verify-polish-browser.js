import assert from 'node:assert/strict';
import { preview } from 'vite';
import { browserEngines,launchBrowser } from './browser-test-launch.js';

const server=process.argv[2]?null:await preview({preview:{port:4375,strictPort:true}});
const site=process.argv[2]||server.resolvedUrls.local[0];
const shared=site+'?c=698786&t='+(1760000000000).toString(36)+'.480';

async function contrast(page,theme) {
  await page.evaluate(theme=>{ document.documentElement.dataset.theme=theme; },theme);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.evaluate(()=>{
    const luminance = color => color.match(/\d+/g).slice(0,3).map(Number)
      .map(value=>value/255).map(value=>value<=.04045?value/12.92:((value+.055)/1.055)**2.4)
      .reduce((sum,value,index)=>sum+value*[.2126,.7152,.0722][index],0);
    return [['#questionCharCounter',null],['#questionInput','::placeholder'],['#readingModeHint',null]].map(([selector,pseudo])=>{
      const text=document.querySelector(selector);
      let surface=text;
      while (getComputedStyle(surface).backgroundColor==='rgba(0, 0, 0, 0)') surface=surface.parentElement;
      const ink=luminance(getComputedStyle(text,pseudo).color);
      const paper=luminance(getComputedStyle(surface).backgroundColor);
      return (Math.max(ink,paper)+.05)/(Math.min(ink,paper)+.05);
    });
  });
}

async function importReading(page) {
  await page.locator('#questionInput').fill('这项计划如何开始？');
  await page.locator('#readModeTabs [data-value=structured]').click();
  await page.locator('#promptBtn').click();
  const input=JSON.parse((await page.locator('#readingPrompt').inputValue()).split('【卦盘、问题与历史数据】\n')[1].split('\n\n请返回完整')[0]);
  const reply={schema_version:'structured-selection-2',context_id:input.context_id,answer:'象意上更适合继续小步推进。',direction:'favorable',main_choice:{basis_id:'l1',reason:'选取有关的位置。'},factors:[{basis_ids:['l1'],assessment:'support',interpretation:'条件支持推进。'}],background_usage:[],timing_candidates:[],uncertainties:['实际结果取决于后续行动。']};
  await page.locator('#readingPaste').fill(JSON.stringify(reply));
  await page.locator('#readingComplete').check();
  await page.locator('#readingImport').click();
  await page.locator('.reading-conclusion').waitFor();
}

async function desktop(page) {
  await page.goto(shared);
  const first=await page.locator('#castDiagram .gua-diagram-col').evaluateAll(cols=>cols.map(c=>[...c.querySelectorAll('.gd-bar')].map(e=>e.getBoundingClientRect().top)));
  assert.equal(first.length,2);
  assert(first[0].every((value,index)=>Math.abs(value-first[1][index])<.5),JSON.stringify(first));
  const cells=await page.locator('#plateWrap thead th').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().width));
  assert(cells[8]>cells[0] && cells[2]>cells[1] && cells[7]>cells[6],JSON.stringify(cells));
  assert(await page.locator('#plateWrap thead tr').evaluate(node=>node.offsetHeight<36), 'Table headings fit on a single line');
  await importReading(page);
  const visible=()=>page.evaluate(()=>{
    const header=document.querySelector('.app-header').getBoundingClientRect();
    const diagram=document.querySelector('#castDiagram').getBoundingClientRect();
    const answer=document.querySelector('.reading-conclusion').getBoundingClientRect();
    return {header:header.bottom,plate:[diagram.top,diagram.bottom],answer:[answer.top,answer.bottom],scrollY};
  });
  const view=await visible();
  assert(view.plate[0]>=view.header && view.plate[1]<850 && view.answer[0]>=view.header && view.answer[1]<850,JSON.stringify(view));
  await page.locator('.reading-conclusion').evaluate(node=>{node.textContent='分段阅读需要较长的滚动空间。'.repeat(190);});
  await page.evaluate(()=>scrollBy(0,460));
  const scrolled=await visible();
  assert(scrolled.scrollY>=450 && scrolled.plate[0]>=scrolled.header && scrolled.plate[1]<850,JSON.stringify(scrolled));
  console.log('1440 scroll and baselines',view,scrolled,cells.map(Math.round));
}

async function mobile(page,width) {
  await page.goto(site);
  const tileWidths=await page.locator('.cast-options .control-tile').evaluateAll(nodes=>nodes.map(n=>n.offsetWidth));
  assert(Math.abs(tileWidths[0]-tileWidths[1])<.5,JSON.stringify(tileWidths));
  await page.locator('#tabbtn-ai').click();
  const duration=await page.locator('.reading-composer').evaluate(node=>getComputedStyle(node).animationDuration);
  assert.equal(duration,'0.21s');
  await page.locator('#tabbtn-ai').focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('.reading-composer').evaluate(node=>getComputedStyle(node).animationName),'none');
  assert(await page.locator('#readingModeHint').isVisible());
  await page.emulateMedia({reducedMotion:'reduce'});
  for (const theme of ['light','dark']) {
    const values=await contrast(page,theme);
    assert(values.every(value=>value>=4.5),JSON.stringify(values));
    console.log(width,theme,values.map(v=>v.toFixed(2)));
  }
  await page.locator('#interpretBtn').click();
  assert.equal(await page.locator('#readingInputStatus').textContent(),'请先选择解读方式。');
  await page.locator('#readModeTabs [data-value=legacy]').click();
  await page.locator('#interpretBtn').click();
  assert.equal(await page.locator('#readingQuestionStatus').textContent(),'请先填写想问的问题。');
  assert.equal(await page.locator('#questionInput').getAttribute('aria-invalid'),'true');
  await page.locator('#openSettingsBtn').click();
  const taps=await page.locator('#providerTabs button,#modelTabs button').evaluateAll(nodes=>nodes.map(n=>n.offsetHeight));
  assert(taps.every(height=>height>=44),JSON.stringify(taps));
  await page.keyboard.press('Escape');
  await page.locator('#aiSettings').waitFor({state:'hidden'});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  console.log(width,'targets and tiles',taps,tileWidths);
}

async function verify429(page) {
  await page.goto(shared);
  await page.locator('#tabbtn-ai').click();
  await page.locator('#questionInput').fill('这次计划怎么推进？');
  await page.locator('#readModeTabs [data-value=legacy]').click();
  await page.locator('#interpretBtn').click();
  await page.locator('#aiResult .convo-feedback').waitFor();
  assert.equal(await page.locator('#aiResult .convo-live').count(),0);
  assert.equal(await page.locator('#aiResult .convo-feedback').textContent(),'本次生成未完成');
  assert.match(await page.locator('#aiStatus').textContent(), /请求太频繁/);
  assert(await page.locator('#interpretBtn').isEnabled());
  assert.equal(await page.locator('#questionInput').inputValue(),'这次计划怎么推进？');
}

try {
  for(const engine of browserEngines()) {
    const browser=await launchBrowser(engine,site);
    try {
      for(const width of [1440,320,390]) {
        const context=await browser.newContext({viewport:{width,height:850},hasTouch:width<500,serviceWorkers:'block'});
        await context.addInitScript(()=>{
          localStorage.setItem('liuyao_onboarded','1');
          localStorage.setItem('liuyao_deepseek_api_key','AUDIT_MOCK_ONLY');
        });
        await context.route('**/*',route=>{
          const url=route.request().url();
          if(url.startsWith(site)) return route.continue();
          if(url==='https://api.deepseek.com/chat/completions') return route.fulfill({status:429,json:{error:{message:'模拟限流'}}});
          return route.abort();
        });
        const page=await context.newPage();
        page.setDefaultTimeout(9500);
        if(width===1440) await desktop(page);
        else {
          await mobile(page,width);
          await verify429(page);
        }
        await context.close();
        console.log(engine,width,'passed');
      }
    } finally {await browser.close();}
  }
} finally { if (server) await new Promise(resolve=>server.httpServer.close(resolve)); }
