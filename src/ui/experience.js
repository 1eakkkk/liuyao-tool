import { castQuestionInput, questionInput, syncCastingQuestion, syncReadingQuestion } from './dom.js';
import { initializePlateDisplay } from './plate-display.js';
import { castStore } from '../app/cast-store.js';
import { savePlate } from '../storage/unified-reading-history.js';
import { switchTab } from './navigation.js';
import { initializeWorkbench } from './workbench.js';
import { bindSheet, isBottomSheet, showToast } from './dialogs.js';
import { dismissJournalLayer, initializeJournalViews, openJournalRecord, renderHistory, renderStats, resetJournalView } from './history-view.js';
import { overdueRegistrationCount } from './judgment-registration.js';

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? true;

export function initializeExperience() {
  syncReadingQuestion();
  for (const button of document.querySelectorAll('.question-examples [data-example]')) {
    button.addEventListener('click', () => {
      if (castQuestionInput.value) return;
      castQuestionInput.value = button.dataset.example;
      castQuestionInput.dispatchEvent(new Event('input', { bubbles: true }));
      castQuestionInput.focus();
    });
  }
  for (const event of ['input', 'compositionend', 'change']) {
    castQuestionInput.addEventListener(event, syncCastingQuestion);
  }
  questionInput.addEventListener('input', syncReadingQuestion);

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
  let journalTrigger = openButton;
  const sheet = bindSheet(dialog, () => {
    if (journalTrigger.getClientRects().length) journalTrigger.focus({preventScroll:true});
  });
  initializeJournalViews();

  function showJournal(trigger) {
    journalTrigger = trigger;
    panel.classList.add('open');
    openButton.setAttribute('aria-expanded', 'true');
    resetJournalView();
    renderHistory();
    sheet.open();
    document.getElementById('journalFeedback').textContent = '';
    const focus = isBottomSheet() || search.closest('[hidden]') ? closeButton : search;
    focus.focus({preventScroll:true});
  }

  const save = document.getElementById('saveCast');
  save.addEventListener('click', () => {
    const cast = castStore.canonical;
    if (!cast) return;
    const result = savePlate(cast);
    if (result.error) {
      showToast(result.error, 'error');
      return;
    }
    if (!result.existing) {
      renderStats();
      return;
    }
    showJournal(save);
    openJournalRecord(result.id, 'plate');
  });
  openButton.addEventListener('click', () => showJournal(openButton));
  closeButton.addEventListener('click', () => sheet.close());
  dialog.querySelector('[data-action=close-journal]').addEventListener('click', () => sheet.close());
  const registration = document.getElementById('openReadingRegistrationBtn');
  registration.addEventListener('click', () => {
    showJournal(registration);
    openJournalRecord(registration.dataset.historyId, 'review');
  });

  function duringConfirmation() {
    return dialog.querySelector('#confirmOverlay')?.style.display === 'flex';
  }

  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (duringConfirmation()) {
      event.preventDefault(); // The confirmation handler consumes the key and returns focus.
      return;
    }
    if (document.querySelector('.select-menu')) return;
    event.preventDefault();
    if (!dismissJournalLayer()) sheet.close();
  }, true);

  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (duringConfirmation()) {
      event.stopImmediatePropagation();
      document.getElementById('confirmCancelBtn').click();
    } else if (dismissJournalLayer()) {
      event.stopImmediatePropagation();
    }
  }, true);

  dialog.addEventListener('close', () => {
    resetJournalView();
    panel.classList.remove('open');
    openButton.setAttribute('aria-expanded', 'false');
  });
  const count=document.getElementById('historyCount'), badge=document.getElementById('journalBadge');
  function updateBadge() {
    const value=Number(count.textContent)||0;
    const overdue=overdueRegistrationCount();
    badge.textContent=value>99?'99+':String(value);badge.hidden=value===0;
    openButton.toggleAttribute('data-has-overdue', overdue > 0);
    openButton.setAttribute('aria-label',value ? `卦簿，${value} 条问卦记录${overdue ? `，${overdue} 条判断待复盘` : ''}` : overdue ? `卦簿，${overdue} 条判断待复盘` : '卦簿');
  }
  new MutationObserver(updateBadge).observe(count,{childList:true,characterData:true,subtree:true});updateBadge();

  const menu=document.querySelector('.learning-menu');
  menu.querySelectorAll('[data-tab]').forEach(button=>button.addEventListener('click',()=>{
    menu.open=false;document.getElementById(button.dataset.tab).focus({preventScroll:true});
  }));
  document.addEventListener('keydown',event=>{
    if(menu.open && event.key==='Escape'){
      event.preventDefault();
      menu.open=false;
      menu.querySelector('summary').focus({preventScroll:true});
    }
  });
  document.getElementById('openHelpMenuBtn').addEventListener('click',()=>{
    menu.open=false;menu.querySelector('summary').focus({preventScroll:true});
    document.getElementById('helpFab').click();
  });
  document.addEventListener('pointerdown',event=>{if(menu.open && !menu.contains(event.target))menu.open=false;});
  document.querySelector('.site-brand').addEventListener('click',event=>{
    event.preventDefault();switchTab('caster');window.scrollTo({top:0,behavior:reducedMotion()?'instant':'smooth'});
  });
  const themeColor=document.querySelector('meta[name="theme-color"]');
  const updateThemeColor=()=>{themeColor.content=getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim();};
  new MutationObserver(updateThemeColor).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});updateThemeColor();

  const labels={readingPrompt:'生成的提示词',readingPaste:'要整理的外部 AI 回复',readingFollow:'继续追问同一件事'};
  for (const [id,label] of Object.entries(labels)) document.getElementById(id)?.setAttribute('aria-label',label);
  initializePlateDisplay();
  initializeWorkbench();
}
