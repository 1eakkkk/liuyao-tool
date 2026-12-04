import { toastWrap, confirmOverlay, confirmTitle, confirmMsg, confirmOkBtn, confirmCancelBtn, onboardOverlay, onboardCloseBtn, onboardScroll, onboardFade } from './dom.js';
import { updateSegThumb } from './segments.js';
import { state } from '../app/state.js';


let toastTimer, activeToast;

function showToast(message, type = 'info', duration = 3200){
  // Keep the toast inside the native modal's top layer while a sheet is open.
  const toast = document.querySelector('#aiSettings[open] #settingsFeedback, #journalDialog[open] #journalFeedback') ||
    toastWrap.firstElementChild;
  if (activeToast !== toast) activeToast?.classList.remove('show');
  activeToast = toast;
  toast.textContent = message;
  toast.dataset.type = type;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), duration);
}


/* ==================================================================
   弹层焦点管理工具 —— showConfirm 和新手教程弹层共用：
   1) 打开时记住当前聚焦的元素，关闭时把焦点还给它，键盘/屏幕阅读器用户
      不会在弹层关闭后"焦点丢失"、要重新从页面顶部摸索去找回来；
   2) Tab / Shift+Tab 在弹层内部循环，不会漏到背后页面——原生 <dialog> 的
      showModal() 会自带这个行为，但这两个弹层是普通 div 实现的（要兼容
      旧一点的浏览器，且样式/动画已经写好了，不想为了原生对话框推翻重来），
      所以手动补上同样效果。
   ================================================================== */
function getFocusableIn(container){
  return Array.from(container.querySelectorAll(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
  )).filter(el => !el.disabled && el.offsetParent !== null);
}

function trapTabKey(container, e){
  if(e.key !== 'Tab') return;
  const focusable = getFocusableIn(container);
  if(!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if(e.shiftKey && document.activeElement === first){
    e.preventDefault();
    last.focus();
  }else if(!e.shiftKey && document.activeElement === last){
    e.preventDefault();
    first.focus();
  }
}


// 这个弹层是全局单例（复用同一套 confirmOverlay/confirmTitle/…DOM），本身没有"排队"能力：
// 如果在第一次 showConfirm() 还没等到用户点击时，别的入口（目前已知的是"清空历史"按钮，
// 它没有被"AI 解读"/"输出提示词"那几个流程锁住）又调用了一次 showConfirm()，两次调用会
// 共用同一颗"确定"按钮，第二次调用的文案会静默覆盖掉第一次的、并在同一批按钮上再叠一套
// 监听器——用户看到的是第二个弹层的文字，但点一下"确定"会同时把两个 Promise 都 resolve(true)，
// 相当于用户没看到、也没确认过的第一个决定被顺带"点头"了。这里用一条 Promise 链把
// showConfirm 的调用强制排队、同一时间只弹一个，从根上避免这种串线。

const overlayExitTimers = new WeakMap();
const isReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;

function cancelOverlayExit(overlay) {
  const cancel = overlayExitTimers.get(overlay);
  if (cancel) {
    cancel();
    overlayExitTimers.delete(overlay);
  }
}

function showOverlay(overlay) {
  cancelOverlayExit(overlay);
  overlay.style.display = 'flex';
  if (isReducedMotion()) {
    overlay.classList.add('is-open');
    return;
  }
  overlay.getBoundingClientRect();
  overlay.classList.add('is-open');
}

function hideOverlay(overlay, onDone) {
  cancelOverlayExit(overlay);
  overlay.classList.remove('is-open');
  const finish = () => {
    cancelOverlayExit(overlay);
    overlay.style.display = 'none';
    onDone?.();
  };
  if (isReducedMotion()) {
    finish();
    return;
  }
  const onEnd = event => {
    if (event.target === overlay && event.propertyName === 'opacity') finish();
  };
  overlay.addEventListener('transitionend', onEnd);
  const timer = setTimeout(finish, 240);
  overlayExitTimers.set(overlay, () => {
    clearTimeout(timer);
    overlay.removeEventListener('transitionend', onEnd);
  });
}

function showConfirm(message, opts = {}){
  const { title = '确认', okText = '确定', cancelText = '取消' } = opts;
  const run = () => new Promise(resolve=>{
    const previouslyFocused = document.activeElement;
    const originalParent=confirmOverlay.parentNode, originalNext=confirmOverlay.nextSibling;
    const modal=previouslyFocused?.closest('dialog[open]') || [...document.querySelectorAll('dialog[open]')].at(-1);
    // A page overlay cannot receive input behind a native modal's top layer.
    // Reparent the existing singleton for this confirmation, then restore it.
    if(modal) modal.append(confirmOverlay);
    confirmTitle.textContent = title;
    confirmMsg.textContent = message;
    confirmOkBtn.textContent = okText;
    confirmCancelBtn.textContent = cancelText;
    showOverlay(confirmOverlay);
    // 默认焦点给"取消"而不是"确定"：这个弹层大多用在"清空历史"这类不可逆操作上，
    // 键盘用户如果是习惯性按了个Tab+Enter或者手滑碰到回车，落在"取消"上更安全。
    confirmCancelBtn.focus();

    let settled = false;
    function cleanup(result){
      if (settled) return;
      settled = true;
      confirmOkBtn.removeEventListener('click', onOk);
      confirmCancelBtn.removeEventListener('click', onCancel);
      confirmOverlay.removeEventListener('click', onOverlayClick);
      document.removeEventListener('keydown', onKeydown);
      hideOverlay(confirmOverlay, () => {
        if(modal) originalParent.insertBefore(confirmOverlay,originalNext?.parentNode===originalParent?originalNext:null);
        if(previouslyFocused && typeof previouslyFocused.focus === 'function'){
          previouslyFocused.focus();
        }
        resolve(result);
      });
    }
    function onOk(){ cleanup(true); }
    function onCancel(){ cleanup(false); }
    function onOverlayClick(e){ if(e.target === confirmOverlay) cleanup(false); }
    function onKeydown(e){
      if(e.key === 'Escape'){ e.preventDefault();cleanup(false); return; }
      trapTabKey(confirmOverlay, e);
    }

    confirmOkBtn.addEventListener('click', onOk);
    confirmCancelBtn.addEventListener('click', onCancel);
    confirmOverlay.addEventListener('click', onOverlayClick);
    document.addEventListener('keydown', onKeydown);
  });
  // 排到当前链的后面：不管前一个弹层是"确定"还是"取消"结束，都等它彻底 cleanup() 完了、
  // 弹层关掉之后，才轮到这一次的 run() 真正弹出来，两次调用之间不会共享 DOM/监听器。
  const result = state.confirmChain.then(run);
  state.confirmChain = result.catch(()=>{}); // 保底：万一某次 run() 异常，也不能让后面排队的永远卡住
  return result;
}


/* ==================================================================
   新手教程弹层 —— 第一次打开自动弹，之后可以点导航栏的"?"随时重看
   ================================================================== */
const ONBOARD_KEY = 'liuyao_onboarded';



// 内容区滚动到底（或者内容本来就没超过可视高度）时，把底部渐隐提示淡出——
// 已经没有更多内容可看了，不用再暗示"下面还有"。留2px余量，避免小数像素误差导致
// 明明到底了却因为0.3px的差距还残留一点提示。
function updateOnboardFade(){
  if(!onboardScroll || !onboardFade) return;
  const remaining = onboardScroll.scrollHeight - onboardScroll.scrollTop - onboardScroll.clientHeight;
  onboardFade.classList.toggle('hidden', remaining <= 2);
}

function onOnboardKeydown(e){
  if(e.key === 'Escape'){ closeOnboard(); return; }
  trapTabKey(onboardOverlay, e);
}

// 点遮罩关闭：跟 confirmOverlay 的 onOverlayClick 是同一个思路——click 事件会冒泡，
// 只有直接点在遮罩本身（不是卡片或卡片内内容）时 e.target 才等于 onboardOverlay，
// 借此把"点卡片外的空白区域"和"点卡片内任意地方"区分开。
function onOnboardOverlayClick(e){
  if(e.target === onboardOverlay) closeOnboard();
}

function openOnboard(){
  state.onboardPreviouslyFocused = document.activeElement;
  showOverlay(onboardOverlay);
  if(onboardScroll){ onboardScroll.scrollTop = 0; }
  updateOnboardFade();
  onboardCloseBtn.focus();
  document.addEventListener('keydown', onOnboardKeydown);
  onboardOverlay.addEventListener('click', onOnboardOverlayClick);
}

function closeOnboard(){
  document.removeEventListener('keydown', onOnboardKeydown);
  onboardOverlay.removeEventListener('click', onOnboardOverlayClick);
  const previous = state.onboardPreviouslyFocused;
  state.onboardPreviouslyFocused = null;
  hideOverlay(onboardOverlay);
  if(previous && typeof previous.focus === 'function'){
    previous.focus();
  }
}

export const isBottomSheet = () => window.matchMedia?.('(max-width: 640px)')?.matches ?? false;

let lockedScrollStyle = null;
function lockPageScroll() {
  if (lockedScrollStyle !== null) return;
  lockedScrollStyle = document.documentElement.style.overflow;
  document.documentElement.style.overflow = 'hidden';
}
function syncPageScrollLock() {
  if (lockedScrollStyle === null) return;
  if (!document.querySelector('dialog[open]')) {
    document.documentElement.style.overflow = lockedScrollStyle;
    lockedScrollStyle = null;
  }
}

function hasActiveConfirm(dialog) {
  const overlay = dialog.querySelector('#confirmOverlay');
  return !!overlay && (overlay.classList.contains('is-open') || overlay.style.display === 'flex');
}

export function bindSheet(dialog, onClosed, { onBeforeClose } = {}) {
  let cancelExit;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  function clearSheetVars() {
    dialog.style.removeProperty('--sheet-translate');
    dialog.style.removeProperty('--sheet-backdrop-opacity');
    dialog.style.removeProperty('--sheet-exit-ms');
    dialog.style.removeProperty('transform');
    dialog.style.removeProperty('transition');
  }

  function open() {
    cancelExit?.();
    clearSheetVars();
    if (!dialog.open) {
      lockPageScroll();
      dialog.showModal();
      // Commit the offscreen panel and transparent backdrop before opening.
      dialog.getBoundingClientRect();
      getComputedStyle(dialog, '::backdrop').opacity;
    }
    dialog.classList.add('sheet-visible');
    dialog.querySelectorAll('.seg-track').forEach(updateSegThumb);
  }

  function close({ dragY = 0 } = {}) {
    if (!dialog.open || !dialog.classList.contains('sheet-visible')) return;
    onBeforeClose?.();
    const finish = () => {
      cancelExit?.();
      dialog.close();
      clearSheetVars();
      syncPageScrollLock();
      onClosed?.();
    };
    if (reducedMotion?.matches) {
      dialog.classList.remove('sheet-visible');
      finish();
      return;
    }

    let exitMs = 450;
    if (dragY > 0 && isBottomSheet()) {
      const total = Math.max(1, dialog.offsetHeight + 24);
      const remainingRatio = Math.max(0, Math.min(1, (total - dragY) / total));
      exitMs = Math.round(180 + remainingRatio * 160);
      // Hand off the dragged vertical offset to transform so exit glides smoothly without stacking.
      dialog.style.transition = 'none';
      dialog.style.transform = `translateY(${dragY}px)`;
      dialog.style.removeProperty('--sheet-translate');
      dialog.getBoundingClientRect();
      dialog.style.removeProperty('transition');
      dialog.style.removeProperty('transform');
      dialog.style.setProperty('--sheet-exit-ms', `${exitMs}ms`);
    }
    dialog.style.removeProperty('--sheet-backdrop-opacity');
    dialog.classList.remove('sheet-visible');

    const onExit = event => {
      if (event.target === dialog && !event.pseudoElement && event.propertyName === 'transform') finish();
    };
    dialog.addEventListener('transitionend', onExit);
    const timer = setTimeout(finish, exitMs + 70);
    cancelExit = () => {
      clearTimeout(timer);
      dialog.removeEventListener('transitionend', onExit);
      cancelExit = undefined;
    };
  }

  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!hasActiveConfirm(dialog)) close();
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog || hasActiveConfirm(dialog)) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
      event.clientY < box.top || event.clientY > box.bottom) {
      close();
    }
  });
  dialog.addEventListener('close', syncPageScrollLock);
  return {open, close};
}

export function bindSheetGrip(dialog, dismiss) {
  const handles = [dialog.querySelector('.sheet-grip'), dialog.querySelector('.drawer-header')].filter(Boolean);
  let pointer = null, activeHandle = null, startY = 0, lastY = 0, lastTime = 0, velocity = 0, currentOffset = 0;

  function onDown(event) {
    if (!isBottomSheet() || !event.isPrimary || event.button !== 0 || hasActiveConfirm(dialog)) return;
    if (event.target instanceof Element &&
      event.target.closest('button, a, input, select, textarea, label, [role="button"]')) return;
    pointer = event.pointerId;
    activeHandle = event.currentTarget;
    startY = lastY = event.clientY;
    lastTime = event.timeStamp || performance.now();
    velocity = 0;
    currentOffset = 0;
    activeHandle.setPointerCapture?.(pointer);
    dialog.classList.add('sheet-dragging');
  }

  function onMove(event) {
    if (event.pointerId !== pointer) return;
    const now = event.timeStamp || performance.now();
    const dt = now - lastTime;
    if (dt > 0) {
      const instantV = (event.clientY - lastY) / dt;
      velocity = velocity * 0.4 + instantV * 0.6;
      lastY = event.clientY;
      lastTime = now;
    }
    const rawDy = event.clientY - startY;
    const offset = rawDy >= 0
      ? rawDy
      : -(1 - 1 / (1 + Math.abs(rawDy) / 80)) * 22;
    currentOffset = offset;
    dialog.style.setProperty('--sheet-translate', `0 ${offset.toFixed(1)}px`);
    if (rawDy > 0) {
      const progress = Math.min(1, rawDy / Math.max(240, dialog.offsetHeight * 0.7));
      dialog.style.setProperty('--sheet-backdrop-opacity', String(Math.max(0.15, 1 - progress * 0.85)));
    } else {
      dialog.style.removeProperty('--sheet-backdrop-opacity');
    }
  }

  function release(event) {
    if (event.pointerId !== pointer) return;
    const rawDy = event.clientY - startY;
    const shouldDismiss = event.type === 'pointerup' && (rawDy >= 72 || (rawDy >= 28 && velocity >= 0.55));
    pointer = null;
    activeHandle = null;
    dialog.classList.remove('sheet-dragging');
    if (shouldDismiss) {
      dismiss({ dragY: Math.max(0, currentOffset) });
    } else {
      dialog.style.removeProperty('--sheet-translate');
      dialog.style.removeProperty('--sheet-backdrop-opacity');
    }
  }

  for (const handle of handles) {
    handle.addEventListener('pointerdown', onDown);
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', release);
    handle.addEventListener('pointercancel', release);
    handle.addEventListener('lostpointercapture', release);
  }
}

export { showToast, getFocusableIn, trapTabKey, showConfirm, ONBOARD_KEY, updateOnboardFade, onOnboardKeydown, onOnboardOverlayClick, openOnboard, closeOnboard };
