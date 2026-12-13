import assert from 'node:assert/strict';
import fs from 'node:fs';
import {preview} from 'vite';
import {selectTheme, launchBrowser, selectCastingMode } from './browser-test-launch.js';

// Exercise the user's work across navigation and overlays; never call a paid API.
const suppliedTarget=process.argv[2];
const server=suppliedTarget?null:await preview({preview:{port:4369,strictPort:true}});
const target=suppliedTarget || server.resolvedUrls.local[0];
const output=process.env.EXPERIENCE_REPORT_DIR || 'test-results/experience-qa';
fs.mkdirSync(output,{recursive:true});
const engine=process.env.BROWSER_ENGINE || 'chromium';
const browser=await launchBrowser(engine,target);
const reports=[],failures=[];
const check=(condition,message,width)=>{if(!condition)failures.push({width,message});};
try {
  for(const width of [1280,390,320]) {
    const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
    await context.addInitScript(()=>localStorage.setItem('liuyao_interpret_history',JSON.stringify([
      {id:'experience-qa-history',ts:Date.now(),type:'legacy',question:'学习计划：问卦记录交互验收',text:'固定测试回复，仅用于验证取消和确认操作。'}
    ])));
    const page=await context.newPage(),errors=[],apiRequests=[];
    page.setDefaultTimeout(30000);
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('https://api.deepseek.com/**',route=>{apiRequests.push(route.request().url());return route.abort();});
    await page.goto(target,{waitUntil:'networkidle'});
    const overflow=()=>page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
    const activeId=()=>page.evaluate(()=>document.activeElement?.id || document.activeElement?.tagName);
    const screenshot=async name=>{
      await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
      await page.screenshot({path:`${output}/${width}-${name}.png`,fullPage:true,animations:'disabled'});
    };
    const journal=page.locator('#journalDialog');
    await page.locator('#openSettingsBtn').click();
    check(await page.locator('#aiSettings').evaluate(dialog=>dialog.matches(':modal')),'Header opens native settings',width);
    if (width<=640) {
      await page.locator('#saveProviderBtn').scrollIntoViewIfNeeded();
      check(await page.locator('#aiSettings .settings-content').evaluate(scroller=>{
        const bottom=scroller.getBoundingClientRect().bottom;
        return parseFloat(getComputedStyle(scroller).paddingBottom)>=24 &&
          [...scroller.querySelectorAll('#saveProviderBtn, #testProviderBtn')].every(btn=>btn.getBoundingClientRect().bottom<=bottom);
      }),'Settings actions can be reached with bottom space in the sheet',width);
    }
    await page.keyboard.press('Escape');
    await page.locator('#aiSettings').waitFor({state:'hidden'});
    check(await activeId()==='openSettingsBtn','Settings returns focus to header trigger',width);
    const question='六周内完成学习计划，需要注意什么？';
    await page.locator('#castQuestionInput').fill(question);
    await page.locator('#openJournalBtn').click();
    check(await journal.isVisible(),'Global journal opens from casting',width);
    check(await activeId()===(width<=640?'closeJournalBtn':'aiHistorySearch'),'Initial journal focus respects the sheet layout',width);
    await screenshot('journal');
    if (width<=640) {
      await page.locator('#aiHistorySearch').focus();
      check(await page.evaluate(()=>{
        const viewport=window.visualViewport, bottom=innerHeight-250;
        Object.defineProperty(viewport,'height',{configurable:true,value:bottom});
        viewport.dispatchEvent(new Event('resize'));
        const dialog=document.getElementById('journalDialog');
        const aboveKeyboard=dialog.getBoundingClientRect().bottom<=bottom+1;
        delete viewport.height;
        viewport.dispatchEvent(new Event('resize'));
        return aboveKeyboard;
      }),'Journal sheet stays above the mobile keyboard',width);
    }
    const journalBox=await journal.boundingBox();
    check(journalBox.x>=0&&journalBox.x+journalBox.width<=width+1,'Journal stays within viewport after entrance',width);
    if (width<=640) {
      check(journalBox.x === 0 && Math.abs(journalBox.width - width) < 1, 'Phone journal reaches both edges', width);
      check(await journal.locator('.sheet-grip').count() === 0, 'Phone journal uses explicit navigation', width);
    }
    await page.locator('#aiHistorySearch').fill('学习计划');
    await page.locator('.history-item-head').first().click();
    await page.locator('#journalMoreBtn').click();
    const confirmation = page.locator('#confirmOverlay');
    check(await page.locator('.history-item-del').evaluate(btn => {
      const style = getComputedStyle(btn);
      return style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.boxShadow === 'none';
    }), 'Delete uses an unfilled text action', width);
    await page.locator('.history-item-del').click();
    await confirmation.waitFor({state:'visible'});
    const confirmationCancel = await journal.evaluate(node => !node.dispatchEvent(new Event('cancel', {cancelable:true})));
    check(confirmationCancel, 'Dialog cancel is prevented while confirmation is open', width);
    await confirmation.waitFor({state:'hidden'});
    check(await page.locator('#journalMore').isVisible(), 'Cancel closes only the confirmation', width);
    await page.keyboard.press('Escape');
    check(await page.locator('#journalMore').isHidden() && await activeId()==='journalMoreBtn', 'Escape returns focus to More', width);
    await page.locator('#journalBackBtn').click();
    check(await page.locator('#aiHistorySearch').inputValue()==='学习计划', 'Back preserves the search', width);
    await page.locator('#closeJournalBtn').click();
    await journal.waitFor({state:'hidden'});
    await page.locator('#openJournalBtn').click();
    check(await page.locator('#aiHistorySearch').inputValue()==='学习计划', 'Journal preserves a search while records exist', width);
    check(await page.locator('.journal-body').evaluate(node => node.scrollTop===0), 'Reopening starts at the top', width);
    await page.locator('#journalBackupBtn').click();
    if (width<=640) {
      check(await page.locator('.journal-body').evaluate(scroller=>{
        scroller.scrollTop=scroller.scrollHeight;
        const action=scroller.querySelector('#clearHistoryBtn').getBoundingClientRect();
        return action.top>=scroller.getBoundingClientRect().top && scroller.getBoundingClientRect().bottom-action.bottom>=23;
      }),'Clear history is fully visible above the bottom safe space',width);
    }
    const historyBefore=await page.evaluate(()=>localStorage.getItem('liuyao_interpret_history'));
    await page.locator('#clearHistoryBtn').click();
    await confirmation.waitFor({state:'visible'});
    check(await activeId()==='confirmCancelBtn','History confirmation receives focus above the journal',width);
    await page.locator('#confirmCancelBtn').click();
    await confirmation.waitFor({state:'hidden'});
    check(await journal.isVisible(),'Cancelling clear history leaves the journal open',width);
    check(await page.evaluate(()=>localStorage.getItem('liuyao_interpret_history'))===historyBefore,'Cancel keeps history unchanged',width);
    check(await activeId()==='clearHistoryBtn','Cancel returns focus to the clear-history trigger',width);
    await page.locator('#clearHistoryBtn').click();
    await confirmation.waitFor({state:'visible'});
    await page.keyboard.press('Escape');
    await confirmation.waitFor({state:'hidden'});
    check(await journal.isVisible(),'Escape closes only the confirmation, preserving the journal',width);
    check(await page.evaluate(()=>localStorage.getItem('liuyao_interpret_history'))===historyBefore,'Escape keeps history unchanged',width);
    await page.locator('#clearHistoryBtn').click();
    await confirmation.waitFor({state:'visible'});
    await page.locator('#confirmOkBtn').click();
    await confirmation.waitFor({state:'hidden'});
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('liuyao_interpret_history')).length===0);
    check(await page.locator('.history-item').count()===0,'Confirmed clear removes the visible records',width);
    const journalFeedback=page.locator('#journalFeedback');
    check(await journalFeedback.isVisible()&&(await journalFeedback.textContent()).includes('历史记录已清空'),'Clear-history success feedback is visible inside the journal',width);
    check(await journal.isVisible(),'Confirmed clear keeps the journal available',width);
    await screenshot('journal-feedback');
    await page.locator('#journalBackBtn').click();
    check(await page.locator('#aiHistorySearch').isHidden()&&await page.locator('#clearHistoryBtn').isHidden(),'Empty journal hides search and clear-history actions',width);
    check(await activeId()!=='clearHistoryBtn','Clearing history moves focus away from the hidden action',width);
    await page.keyboard.press('Escape');
    await journal.waitFor({state:'hidden'});
    check(await activeId()==='openJournalBtn','Escape returns focus to global journal trigger',width);
    check(await page.locator('#castQuestionInput').inputValue()===question,'Journal preserves casting question',width);
    check(await page.locator('#questionInput').inputValue()===question,'Casting question is available to AI',width);
    check(!await overflow(),'Casting page fits viewport',width);
    await screenshot('casting');
    await page.locator('#openJournalBtn').click();
    await page.keyboard.press('Escape');await page.keyboard.press('Escape');await page.keyboard.press('Escape');
    await journal.waitFor({state:'hidden'});
    check(await activeId()==='openJournalBtn','Repeated Escape during entrance still closes the journal',width);
    if (width>640) {
      await page.locator('#openJournalBtn').click();
      await page.mouse.click(2,450);
      await journal.waitFor({state:'hidden'});
      check(await activeId()==='openJournalBtn','Backdrop click closes the desktop journal and restores focus',width);
    } else {
      await page.locator('#openSettingsBtn').click();
      const gripTarget = page.locator('#aiSettings .sheet-grip');
      await gripTarget.hover();
      const grip = await gripTarget.boundingBox();
      await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);
      await page.mouse.down();
      await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2+105,{steps:4});
      await page.mouse.up();
      await page.locator('#aiSettings').waitFor({state:'hidden'});
      check(await activeId()==='openSettingsBtn','Settings grip dismissal returns focus',width);
    }

    const learning=page.locator('.learning-menu');
    await learning.locator('summary').click();
    const menuBox=await page.locator('.learning-nav').boundingBox();
    check(menuBox.x>=0 && menuBox.x+menuBox.width<=width+1,'Learning menu fits viewport',width);
    await page.keyboard.press('Escape');
    check(!await learning.evaluate(node=>node.open),'Escape closes learning menu',width);
    check(await learning.locator('summary').evaluate(node=>node===document.activeElement),'Learning Escape returns focus to menu trigger',width);
    await learning.locator('summary').click();
    await page.locator('[data-tab=basics]').click();
    check(await page.locator('#basics').isVisible(),'Learning navigation opens selected page',width);
    check(!await learning.evaluate(node=>node.open),'Learning menu closes after selection',width);
    await page.locator('#openJournalBtn').click();
    check(await page.locator('#aiHistorySearch').isHidden()&&await activeId()==='closeJournalBtn','Reopening an empty journal places focus on the close button',width);
    await page.locator('#closeJournalBtn').click();
    await journal.waitFor({state:'hidden'});
    check(await page.locator('#basics').isVisible(),'Journal leaves selected learning page intact',width);
    check(await activeId()==='openJournalBtn','Close button restores journal trigger focus',width);

    await selectTheme(page,'dark');
    check(await page.locator('html').getAttribute('data-theme')==='dark','Dark theme applies',width);
    check(!await overflow(),'Learning page fits in dark theme',width);
    await screenshot('dark-learning');
    await page.locator('[data-tab=caster]').click();
    await selectCastingMode(page,'manual');
    for(const [index,value] of [7,8,9,7,6,8].entries())await page.locator(`#manualLine${index}`).selectOption(String(value));
    await page.locator('#manualCastBtn').click();
    await page.locator('[data-plate-view=pro]').click();
    await page.locator('#castSummary').waitFor({state:'visible'});
    if (width>=960) {
      check(await page.getByRole('button',{name:'定位左盘'}).isVisible(),'Desktop shortcut describes the left column',width);
      check(await page.locator('#caster #castWorkbench #readingWorkspace').isVisible(),'Desktop cast reveals both columns immediately',width);
      check(await page.locator('.workbench-plate').evaluate(node=>getComputedStyle(node).position==='sticky'),'Plate is sticky inside the workbench',width);
    }
    const plate=await page.locator('#plateWrap').textContent();
    const questionAfterCast=await page.locator('#castQuestionInput').inputValue();
    await page.locator('#gotoAiTabBtn').click();
    check(await page.locator('#ai').isVisible(),'Manual cast hands off to AI',width);
    check(await page.locator('#questionInput').inputValue()===questionAfterCast,'Cast and AI question stay synchronized after generation',width);
    await page.locator('#questionInput').fill(question+' 先从每天半小时开始。');
    if (width>=960) {
      await page.evaluate(()=>{window.testPlate=document.getElementById('plateWrap');});
      await page.setViewportSize({width:959,height:900});
      await page.locator('#castWorkbench').waitFor({state:'hidden'});
      check(!await page.locator('#plateWrap').isVisible(),'959px uses a separate plate view',width);
      check(await page.getByRole('button',{name:'看盘面'}).isVisible(),'Narrow view keeps the mobile plate label',width);
      await page.setViewportSize({width:960,height:900});
      await page.locator('#ai #castWorkbench #plateWrap').waitFor();
      check(await page.evaluate(()=>window.testPlate===document.getElementById('plateWrap')),'Layout reuses the original plate',width);
      check((await page.locator('#questionInput').inputValue()).endsWith('每天半小时开始。'),'Resizing preserves the reading draft',width);
      check(!await overflow(),'Workbench fits at 960px',width);
      await page.setViewportSize({width,height:900});
    } else {
      await page.locator('#bgSwitch').click();
      check((await page.locator('#bgSwitch').getAttribute('aria-checked'))==='true','Background toggle can be opened in the narrow layout',width);
      await page.locator('.reading-composer').evaluate(node=>Promise.all(node.getAnimations().filter(animation=>animation.animationName==='staggerRise').map(animation=>animation.finished)));
      check(await page.locator('#viewCurrentCastBtn').evaluate(button=>{
        const rect=button.getBoundingClientRect(), bar=button.closest('#currentCastStatus').getBoundingClientRect();
        const fields=[...document.querySelectorAll('#currentCastSummary > span')];
        return getComputedStyle(button).position!=='fixed' && rect.right<=bar.right && rect.height>=44 &&
          fields.length===2 && fields.every(field=>field.getBoundingClientRect().right<=rect.left) &&
          rect.bottom<document.querySelector('#backgroundCheck').getBoundingClientRect().top;
      }),'Mobile cast status fits both hexagrams and leaves the background controls clear',width);
      await page.locator('#bgSwitch').click();
    }
    await page.locator('#openJournalBtn').click();
    check(await journal.isVisible(),'Header journal opens from the reading workspace',width);
    await page.keyboard.press('Escape');
    await journal.waitFor({state:'hidden'});
    check(await activeId()==='openJournalBtn','Journal returns focus to the header trigger',width);
    check((await page.locator('#questionInput').inputValue()).endsWith('每天半小时开始。'),'Journal preserves AI draft',width);
    await page.locator('#viewCurrentCastBtn').click();
    check(await page.locator('#plateWrap').textContent()===plate,'Returning from AI preserves the original plate',width);
    check((await page.locator('#castQuestionInput').inputValue()).endsWith('每天半小时开始。'),'AI edits follow the question back to casting',width);
    check(!await overflow(),'Populated plate fits viewport',width);
    await screenshot('plate');

    await page.emulateMedia({reducedMotion:'reduce'});
    await page.locator('[data-tab=ai]').click();
    await page.locator('#openJournalBtn').click();
    await page.locator('#closeJournalBtn').click();
    await journal.waitFor({state:'hidden'});
    check(await page.evaluate(()=>document.getAnimations().filter(animation=>animation.playState==='running').length)===0,'Reduced motion leaves no running transitions',width);
    check(!await overflow(),'AI page fits viewport with reduced motion',width);
    check(errors.length===0,`No browser exceptions: ${errors.join('; ')}`,width);
    check(apiRequests.length===0,'Navigation and journal require no API calls',width);
    reports.push({engine,width,questionAfterCast,nestedConfirmation:'cancel-escape-confirm',journalFeedback:true,errors,apiRequests:apiRequests.length});
    await context.close();
  }
} finally {await browser.close();if(server)await new Promise(resolve=>server.httpServer.close(resolve));}
fs.writeFileSync(`${output}/report.json`,JSON.stringify({reports,failures},null,2)+'\n');
console.log(JSON.stringify({reports,failures},null,2));
assert.equal(failures.length,0,'Experience checks failed; see report.json');
