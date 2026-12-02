import { toastWrap, confirmOverlay, confirmTitle, confirmMsg, confirmOkBtn, confirmCancelBtn, onboardOverlay, onboardCloseBtn, onboardScroll, onboardFade } from './dom.js';
import { updateSegThumb } from './segments.js';
import { state } from '../app/state.js';


let toastTimer;

function showToast(message, type = 'info', duration = 3200){
  // Native modal dialogs render above page-level toasts; keep feedback in that layer.
  const settings = document.getElementById('aiSettings');
  const feedback = document.getElementById('settingsFeedback');
  if (settings?.open && feedback) {
    feedback.textContent = message;
    feedback.dataset.type = type;
    return;
  }
  const journalFeedback=document.getElementById('journalFeedback');
  if(document.getElementById('journalDialog')?.open && journalFeedback){
    journalFeedback.textContent=message;journalFeedback.dataset.type=type;return;
  }
  const toast = toastWrap.firstElementChild;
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
    confirmOverlay.style.display = 'flex';
    // 默认焦点给"取消"而不是"确定"：这个弹层大多用在"清空历史"这类不可逆操作上，
    // 键盘用户如果是习惯性按了个Tab+Enter或者手滑碰到回车，落在"取消"上更安全。
    confirmCancelBtn.focus();

    function cleanup(result){
      confirmOverlay.style.display = 'none';
      if(modal) originalParent.insertBefore(confirmOverlay,originalNext?.parentNode===originalParent?originalNext:null);
      confirmOkBtn.removeEventListener('click', onOk);
      confirmCancelBtn.removeEventListener('click', onCancel);
      confirmOverlay.removeEventListener('click', onOverlayClick);
      document.removeEventListener('keydown', onKeydown);
      if(previouslyFocused && typeof previouslyFocused.focus === 'function'){
        previouslyFocused.focus();
      }
      resolve(result);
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
  onboardOverlay.style.display = 'flex';
  if(onboardScroll){ onboardScroll.scrollTop = 0; }
  updateOnboardFade();
  onboardCloseBtn.focus();
  document.addEventListener('keydown', onOnboardKeydown);
  onboardOverlay.addEventListener('click', onOnboardOverlayClick);
}

function closeOnboard(){
  onboardOverlay.style.display = 'none';
  document.removeEventListener('keydown', onOnboardKeydown);
  onboardOverlay.removeEventListener('click', onOnboardOverlayClick);
  if(state.onboardPreviouslyFocused && typeof state.onboardPreviouslyFocused.focus === 'function'){
    state.onboardPreviouslyFocused.focus();
  }
  state.onboardPreviouslyFocused = null;
}

export const isBottomSheet = () => window.matchMedia?.('(max-width: 640px)')?.matches ?? false;

export function bindSheet(dialog, onClosed) {
  let cancelExit;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  function open() {
    cancelExit?.();
    dialog.style.removeProperty('--sheet-translate');
    if (!dialog.open) {
      dialog.showModal();
      // Commit the offscreen panel and transparent backdrop before opening.
      dialog.getBoundingClientRect();
      getComputedStyle(dialog, '::backdrop').opacity;
    }
    dialog.classList.add('sheet-visible');
    dialog.querySelectorAll('.seg-track').forEach(updateSegThumb);
  }

  function close() {
    if (!dialog.open || !dialog.classList.contains('sheet-visible')) return;
    dialog.classList.remove('sheet-visible');
    const finish = () => {
      cancelExit?.();
      dialog.close();
      dialog.style.removeProperty('--sheet-translate');
      onClosed?.();
    };
    if (reducedMotion?.matches) { finish(); return; }

    const onExit = event => {
      if (event.target === dialog && !event.pseudoElement && event.propertyName === 'transform') finish();
    };
    dialog.addEventListener('transitionend', onExit);
    const timer = setTimeout(finish, 520);
    cancelExit = () => {
      clearTimeout(timer);
      dialog.removeEventListener('transitionend', onExit);
      cancelExit = undefined;
    };
  }

  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!dialog.querySelector('#confirmOverlay')) close();
  });
  return {open, close};
}

export function bindSheetGrip(dialog, dismiss) {
  const grip = dialog.querySelector('.sheet-grip');
  let pointer = null, start = 0;
  grip.addEventListener('pointerdown', event => {
    if (!isBottomSheet() || !event.isPrimary || event.button !== 0 ||
      dialog.querySelector('#confirmOverlay')?.style.display === 'flex') return;
    pointer = event.pointerId;
    start = event.clientY;
    grip.setPointerCapture(pointer);
    dialog.classList.add('sheet-dragging');
  });
  grip.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer) return;
    dialog.style.setProperty('--sheet-translate', `0 ${Math.max(0, event.clientY - start)}px`);
  });
  function release(event) {
    if (event.pointerId !== pointer) return;
    pointer = null;
    dialog.classList.remove('sheet-dragging');
    if (event.type === 'pointerup' && event.clientY - start >= 72) {
      dismiss();
    } else {
      dialog.style.removeProperty('--sheet-translate');
    }
  }
  grip.addEventListener('pointerup', release);
  grip.addEventListener('pointercancel', release);
  grip.addEventListener('lostpointercapture', release);
}

export { showToast, getFocusableIn, trapTabKey, showConfirm, ONBOARD_KEY, updateOnboardFade, onOnboardKeydown, onOnboardOverlayClick, openOnboard, closeOnboard };
