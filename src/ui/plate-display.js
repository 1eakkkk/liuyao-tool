import { safeGetItem, safeSetItem } from '../storage/local.js';
import { castStore } from '../app/cast-store.js';
import { loadHistory } from '../storage/history.js';
import { findSavedPlate } from '../storage/unified-reading-history.js';
import { syncWorkbench } from './workbench.js';
import { switchTab } from './navigation.js';

const preference = 'liuyao_plate_view';
const el = id => document.getElementById(id);
let displayedId;

export function setPlateExpanded(open) {
  const button = el('expandPlate');
  button.setAttribute('aria-expanded', String(open));
  button.textContent = open ? '收起完整排盘' : '查看完整排盘';
  el('castSummary').closest('.cast-result').classList.toggle('show-plate', open);
}

export function updatePlateSave(history) {
  const button = el('saveCast');
  const cast = castStore.canonical;
  const saved = cast && findSavedPlate(history ?? loadHistory(), cast);
  const label = saved ? '已存 · 查看' : '存入卦簿';
  if (label === button.textContent) return;
  button.textContent = label;
  if (saved) button.setAttribute('aria-haspopup', 'dialog');
  else button.removeAttribute('aria-haspopup');
}

export function updatePlateQuestion(cast) {
  const question = el('plateQuestion');
  const text = cast?.question.text.trim() || '';
  if (text !== question.textContent || displayedId !== cast?.meta.cast_id) {
    updatePlateSave();
    question.textContent = text;
    question.parentElement.hidden = !text;
    const toggle = el('toggleQuestion');
    toggle.hidden = text.length <= 54 && text.split('\n').length <= 3;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.textContent = '展开问题';
  }
  if (displayedId !== cast?.meta.cast_id) {
    displayedId = cast?.meta.cast_id;
    el('castSummary').closest('.cast-result').classList.remove('show-composer');
    setPlateExpanded(false);
  }
}

export function initializePlateDisplay() {
  const summary = el('castSummary');
  const result = summary.closest('.cast-result');
  const buttons = result.querySelectorAll('[data-plate-view]');
  const expand = el('expandPlate');
  const toggle = el('toggleQuestion');
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? '收起问题' : '展开问题';
  });
  function select(mode) {
    result.dataset.view = mode;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.plateView === mode));
  }
  select(safeGetItem(preference) === 'pro' ? 'pro' : 'simple');
  for (const button of buttons) {
    button.addEventListener('click', () => {
      const mode = button.dataset.plateView;
      if (result.dataset.view === mode) return;
      select(mode);
      safeSetItem(preference, mode);
      setPlateExpanded(false);
      if (el('ai').classList.contains('active')) switchTab('caster', {animate:false});
      else syncWorkbench();
      button.focus({preventScroll:true});
      summary.scrollIntoView({block:'start', behavior:'instant'});
    });
  }
  expand.addEventListener('click', () => {
    const open = expand.getAttribute('aria-expanded') !== 'true';
    setPlateExpanded(open);
    expand.scrollIntoView({block:open ? 'start' : 'nearest', behavior:'instant'});
  });
}
