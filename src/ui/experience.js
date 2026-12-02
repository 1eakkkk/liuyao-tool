import { switchTab } from './navigation.js';
import { initializeWorkbench } from './workbench.js';
import { bindSheet, bindSheetGrip, isBottomSheet } from './dialogs.js';
import { renderHistory } from './history-view.js';

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? true;

export function initializeExperience() {
  const question=document.getElementById('questionInput');
  const castingQuestion=document.getElementById('castQuestionInput');
  // Keep a single question value for all existing guards, requests and exports.
  castingQuestion.value=question.value;
  castingQuestion.addEventListener('input',()=>{
    question.value=castingQuestion.value;
    question.dispatchEvent(new Event('input',{bubbles:true}));
  });
  question.addEventListener('input',()=>{castingQuestion.value=question.value;});

  const viewport=window.visualViewport;
  let viewportWidth=window.innerWidth;
  let restingHeight=window.innerHeight;
  function syncKeyboard(){
    const editing = document.activeElement?.matches('textarea,input:not([type=checkbox],[type=radio],[type=file])');
    if (!editing || window.innerWidth !== viewportWidth) {
      viewportWidth=window.innerWidth;
      restingHeight=window.innerHeight;
    }
    const visibleHeight = viewport?.height ?? window.innerHeight;
    const keyboardOpen=editing && (viewport?.scale ?? 1)===1 &&
      Math.max(restingHeight,window.innerHeight)-visibleHeight>150;
    document.body.classList.toggle('keyboard-open',keyboardOpen);
    if (keyboardOpen) {
      const covered = Math.max(0, window.innerHeight - visibleHeight - (viewport?.offsetTop ?? 0));
      document.body.style.setProperty('--sheet-keyboard-gap', `${covered}px`);
      document.body.style.setProperty('--sheet-visible-height', `${visibleHeight}px`);
    } else {
      document.body.style.removeProperty('--sheet-keyboard-gap');
      document.body.style.removeProperty('--sheet-visible-height');
    }
  }
  viewport?.addEventListener('resize',syncKeyboard);
  viewport?.addEventListener('scroll',syncKeyboard);
  window.addEventListener('resize',syncKeyboard);
  document.addEventListener('focusout',()=>requestAnimationFrame(syncKeyboard));

  const dialog=document.getElementById('journalDialog');
  const panel=document.getElementById('historyPanel');
  const search=document.getElementById('aiHistorySearch');
  const openButton=document.getElementById('openJournalBtn');
  const closeButton=document.getElementById('closeJournalBtn');
  const journalBody=dialog.querySelector('.journal-body');
  let journalTrigger=openButton, journalScroll=0;
  const sheet = bindSheet(dialog, () => {
    if (journalTrigger.getClientRects().length) journalTrigger.focus({preventScroll:true});
  });
  const readingScroll=new Map();
  function captureJournalView(){
    journalScroll=journalBody.scrollTop;
    panel.querySelectorAll('.history-item[data-id]').forEach(item=>{
      const body=item.querySelector('.history-item-body');
      if(body)readingScroll.set(item.dataset.id,body.scrollTop);
    });
  }
  function restoreJournalView(){
    panel.querySelectorAll('.history-item[data-id]').forEach(item=>{
      const body=item.querySelector('.history-item-body');
      if(body&&readingScroll.has(item.dataset.id))body.scrollTop=readingScroll.get(item.dataset.id);
    });
    journalBody.scrollTop=journalScroll;
  }
  function showJournal(trigger) {
    journalTrigger=trigger || journalTrigger;
    panel.classList.add('open');
    openButton.setAttribute('aria-expanded','true');
    sheet.open();
    document.getElementById('journalFeedback').textContent='';
    const focusTarget=journalScroll>0 || isBottomSheet() || !search.getClientRects().length ? closeButton : search;
    focusTarget.focus({preventScroll:true});
    restoreJournalView();
  }
  function closeJournal() {
    if (!dialog.classList.contains('sheet-visible')) return;
    captureJournalView();
    sheet.close();
  }
  openButton.addEventListener('click',()=>{
    renderHistory();
    showJournal(openButton);
  });
  closeButton.addEventListener('click',closeJournal);
  bindSheetGrip(dialog, closeJournal);
  const registration = document.getElementById('openReadingRegistrationBtn');
  registration.addEventListener('click', () => {
    const row = () => [...panel.querySelectorAll('.history-item')].find(item => item.dataset.id === registration.dataset.historyId);
    renderHistory();
    if (!row() && search.value) {
      search.value = '';
      renderHistory();
    }
    const item = row();
    const form = item?.querySelector('details[data-view="registration"]');
    if (!form) return;
    showJournal(registration);
    const head = item.querySelector('.history-item-head');
    if (head.getAttribute('aria-expanded') === 'false') head.click();
    form.closest('details[data-view="feedback"]').open = true;
    form.open = true;
    const summary = form.querySelector('summary');
    summary.focus({preventScroll:true});
    summary.scrollIntoView({block:'nearest'});
  });
  dialog.addEventListener('keydown',event=>{
    // A search input consumes Escape before the dialog's native cancel action.
    // Handle it here, while leaving an open select menu's first Escape alone.
    const confirmation=document.getElementById('confirmOverlay');
    if(confirmation && confirmation.style.display!=='none') return;
    if(event.key==='Escape' && !event.defaultPrevented){event.preventDefault();closeJournal();}
  });
  dialog.addEventListener('cancel',event=>{if (!dialog.querySelector('#confirmOverlay')) closeJournal();}, {capture:true});
  dialog.addEventListener('click',event=>{
    if (event.target!==dialog) return;
    const box=dialog.getBoundingClientRect();
    if (event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom) closeJournal();
  });
  dialog.addEventListener('close',()=>{
    panel.classList.remove('open');openButton.setAttribute('aria-expanded','false');
  });
  const count=document.getElementById('historyCount'), badge=document.getElementById('journalBadge');
  function updateBadge() {
    const value=Number(count.textContent)||0;
    badge.textContent=value>99?'99+':String(value);badge.hidden=value===0;
    openButton.setAttribute('aria-label',value ? `卦簿，${value} 条问卦记录` : '卦簿');
  }
  new MutationObserver(updateBadge).observe(count,{childList:true,characterData:true,subtree:true});updateBadge();

  const menu=document.querySelector('.learning-menu');
  menu.querySelectorAll('[data-tab]').forEach(button=>button.addEventListener('click',()=>{
    menu.open=false;document.getElementById(button.dataset.tab).focus({preventScroll:true});
  }));
  menu.addEventListener('keydown',event=>{
    if(event.key==='Escape'){menu.open=false;menu.querySelector('summary').focus();}
  });
  document.getElementById('openHelpMenuBtn').addEventListener('click',()=>{
    menu.open=false;menu.querySelector('summary').focus({preventScroll:true});
    document.getElementById('helpFab').click();
  });
  document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))menu.open=false;});
  document.querySelector('.site-brand').addEventListener('click',event=>{
    event.preventDefault();switchTab('caster');window.scrollTo({top:0,behavior:reducedMotion()?'instant':'smooth'});
  });
  const themeColor=document.querySelector('meta[name="theme-color"]');
  const updateThemeColor=()=>{themeColor.content=getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim();};
  new MutationObserver(updateThemeColor).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});updateThemeColor();

  const labels={promptOutputText:'生成的提示词',cleanupInputText:'要整理的外部 AI 回复',cleanupOutputText:'整理后的回复',followUpExportInput:'要导出的追问',followUpExportOutput:'生成的追问提示词',followUpInput:'继续追问同一件事'};
  for (const [id,label] of Object.entries(labels)) document.getElementById(id)?.setAttribute('aria-label',label);
  initializeWorkbench();
}
