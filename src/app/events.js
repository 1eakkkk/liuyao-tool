import { initializeReading, startReading, clearReading } from '../ui/reading.js';
import { selectedBackground } from '../ui/background.js';
import { bindDisclosure, setAccordion } from '../ui/disclosure.js';
import { castStore } from './cast-store.js';
import { lineFromSum } from '../core/physics.js';
import { decodePlateShare, initializePlateShare, updatePlateShare } from '../ui/plate-share.js';
import { cx, cy, R, pos, arcPath, activateWxNode } from '../ui/basics.js';
import { buildManualLinesUI, resetManualLines, validateManualLines, renderManualPreview, performManualCast } from '../ui/manual-cast.js';
import { isSameQuestion, checkCastQuota, guardBeforeCast } from '../app/question.js';
import { castInputFromEvent, performBackgroundCast, performCast, performQuickCast } from '../ui/physics-view.js';
import { renderCastCalendarSummary, renderCastQuota, renderPlate, renderPlateFromCastData } from '../ui/casting-view.js';
import { resetConversation } from '../app/conversation.js';
import { renderStats, renderHistory } from '../ui/history-view.js';
import { bindFeedback } from '../ui/outcome-feedback.js';
import { bindJournalBackup } from '../ui/journal-backup.js';
import { tabButtons, switchTab } from '../ui/navigation.js';
import { workbenchOpen, focusWorkbenchPlate } from '../ui/workbench.js';
import { hidePromptExportBoxes } from '../ui/ai-view.js';
import { activeProvider, providerReady } from '../ai/provider.js';
import { syncSelects } from '../ui/selects.js';
import { initializeProviderSettings, updateApiKeyStatus, refreshPriceOverridePlaceholders, fillPriceOverrideInputs, lockApiKeyInput, unlockApiKeyInput } from '../ui/settings.js';
import { showToast, showConfirm, ONBOARD_KEY, updateOnboardFade, openOnboard, closeOnboard, bindSheet, bindSheetGrip } from '../ui/dialogs.js';
import { bindCharCounter } from '../ui/helpers.js';
import { svg, dayGanzhiSelect, dayLookupDateInput, castBtn, plateWrap, castModeToggle, systemCastPanel, manualCastPanel, manualCastBtn, onboardCloseBtn, helpFab, onboardScroll, questionInput, questionCharCounter, interpretBtn, aiStatus, promptBtn, followUpCharCounter, stopGenBtn, toggleSettingsBtn, aiSettings, apiKeyInput, saveKeyBtn, clearKeyBtn, styleSelect, customStyleWrap, customStyleInput, roleSelect, roleHint, customRoleWrap, customRoleInput, effortSelect, modelSelect, priceHit, priceMiss, priceOutput, savePriceOverrideBtn, resetPriceOverrideBtn, gotoAiTabBtn, historyList, clearHistoryBtn } from '../ui/dom.js';
import { LS_KEY_CAST_LOG, configureQuotaNotifications, logCastEvent } from '../storage/cast-log.js';
import { LS_KEY_HISTORY, loadHistory, saveHistory, LS_KEY_LIFETIME_STATS, clearLifetimeStats } from '../storage/history.js';
import { loadRoleChoice, saveRoleChoice, loadCustomRole, saveCustomRole, loadModelChoice, saveModelChoice, savePriceOverride, clearPriceOverride, loadApiKey, saveApiKey, clearApiKey, loadStyleChoice, saveStyleChoice, loadCustomStyle, saveCustomStyle, loadEffortChoice, saveEffortChoice } from '../storage/settings.js';
import { configureStorageNotifications, safeGetItem, safeSetItem } from '../storage/local.js';
import { state } from '../app/state.js';
import { isOffline, offlineMessage } from '../pwa/connectivity.js';
import { ROLE_HINTS } from '../ai/config.js';
import { getTodayJiaziIndex } from '../core/ganzhi.js';
import { BAGUA, WX, JIAZI60 } from '../core/constants.js';

export function initializeApp(){
  configureStorageNotifications(showToast);
  bindFeedback(historyList, renderHistory, showToast);
  bindJournalBackup(renderHistory);
  configureQuotaNotifications(renderCastQuota);
/* ==================================================================
  ③ 逻辑区目录（按出现顺序，各节都有同款横幅注释可搜索跳转）：

  【界面基础】
  tabs 标签切换（role="tablist"/"tab"/"tabpanel"，含左右方向键/Home/End 导航与
  roving tabindex）→ bagua grid 八卦卡片渲染 → wuxing wheel 五行轮盘交互

  【排盘核心（纯数据与算法，与界面无关，最值得测试的部分）】
  najia data 纳甲表/地支五行/六神 → eight-palace 八宫64卦生成（世应位）
  → six relatives 六亲判定 → 60 jiazi / kongwang 六十甲子与空亡
  → getTodayJiaziIndex 今日日柱推算

  【摇卦规则与流程】
  生死寿数问题过滤 → safeSetItem/safeRemoveItem 安全本地存储写入（localStorage
  失败时走 toast 提示，所有用户直接触发的设置写入都走这一层）
  → 摇卦前置校验（一事一挂 + 10分钟频率限制，normQuestion 问题归一化）
  → caster 系统摇卦 → 线下摇卦手动填入（含"修正录入不算重摇"特例）
  → renderPlate 排盘渲染与结构化数据（lastCastData/lastCastQuestion/lastCastTime）

  【通用UI】
  Toast 提示 → 弹层焦点管理工具（getFocusableIn/trapTabKey，Tab循环限制在弹层内，
  showConfirm 和新手教程弹层共用）→ 通用确认弹层 showConfirm（默认焦点在"取消"，
  关闭后焦点还原）→ 新手教程弹层（打开自动聚焦"知道了"，Esc/点击遮罩关闭）

  【AI 解卦】
  ROLE_PRESETS 角色设定 / REPLY_STYLE_PRESETS 回复风格 / PRICE_TABLES 计费单价（分模型）
  → localStorage 键管理（Key/风格/历史）→ stripMarkdown → buildSystemPrompt 系统提示词
  → formatCastDataForAI 排盘转文本 → buildExportPromptText 提示词导出文本（不经API Key）
  → interpretWithDeepSeek 调用API与计费估算
  → UI绑定：Key打码管理（含 interpretBtn 按需显隐）/ 历史记录与累计统计
  → interpretBtn 主流程（含：问题认领10分钟时效 → 判断是否重摇 → 调AI → 写历史）
  → promptBtn 提示词导出主流程（复用同一套问题认领/重摇判断，但不调API、不写历史）
================================================================== */
/* ---------------- 折叠区块：进阶/参考内容默认收起，点标题展开 ---------------- */
document.querySelectorAll('section.block-collapse').forEach((sec, index)=>{
  const h2 = sec.querySelector('h2');
  const hint = document.createElement('span');
  hint.className = 'collapse-hint';
  h2.appendChild(hint);
  bindDisclosure(h2, sec.querySelector('.block-collapse-body'), sec, `section-details-${index}`);
});
document.querySelectorAll('.settings-group.collapsible').forEach((group, index)=>{
  const title = group.querySelector('.settings-group-title');
  bindDisclosure(title, group.querySelector('.settings-group-body'), group, `settings-details-${index}`);
});
// Both entry points use the same current cast; navigation never generates another one.
const workspaceResetNotice = document.getElementById('workspaceResetNotice');
const currentCastSummary = document.getElementById('currentCastSummary');
window.updateCurrentCastStatus = function(){
  const box = document.getElementById('currentCastStatus');
  const d = castStore.legacy;
  const plateReady = !!d?.guaName && !!plateWrap.querySelector('table');
  document.getElementById('castNext').hidden = !plateReady;
  document.getElementById('castSummary').hidden = !plateReady;
  renderCastCalendarSummary(plateReady ? castStore.canonical.calendar : null);
  updatePlateShare(plateReady ? castStore.canonical : null);
  if(d && d.guaName){
    const main = document.createElement('span');
    main.textContent = `本卦 ${d.guaName}`;
    currentCastSummary.replaceChildren(main);
    if (d.bianGuaName && d.bianGuaName !== d.guaName) {
      const changed = document.createElement('span');
      changed.textContent = `→ 变卦 ${d.bianGuaName}`;
      currentCastSummary.append(' ', changed);
    }
    workspaceResetNotice.hidden = true;
    box.style.display = 'flex';
  } else {
    box.style.display = 'none';
    currentCastSummary.textContent = '';
    document.getElementById('castDiagram').replaceChildren();
  }
};
tabButtons.forEach(btn=>{
  btn.addEventListener('click', event => {
    switchTab(btn.dataset.tab, {animate:event.detail > 0});
    if (event.detail > 0 && workbenchOpen()) {
      if (btn.dataset.tab === 'caster') focusWorkbenchPlate();
      if (btn.dataset.tab === 'ai') {
        questionInput.focus({preventScroll:true});
        questionInput.scrollIntoView({block:'nearest', behavior:'instant'});
      }
    }
  });
  // 左右方向键 / Home / End 在标签之间移动焦点并直接切换面板（标准tablist行为，
  // 不需要用户额外按Tab/Enter）；上下方向键留给页面自身滚动，不拦截。
  btn.addEventListener('keydown', (e)=>{
    const peers = tabButtons.filter(b => b.parentElement === btn.parentElement);
    const localIndex = peers.indexOf(btn);
    let targetIndex = null;
    if(e.key === 'ArrowRight') targetIndex = (localIndex + 1) % peers.length;
    else if(e.key === 'ArrowLeft') targetIndex = (localIndex - 1 + peers.length) % peers.length;
    else if(e.key === 'Home') targetIndex = 0;
    else if(e.key === 'End') targetIndex = peers.length - 1;
    if(targetIndex === null) return;
    e.preventDefault();
    const target = peers[targetIndex];
    switchTab(target.dataset.tab, {animate:false});
    target.focus();
  });
});
document.getElementById('baguaGrid').innerHTML = BAGUA.map(g=>`
  <div class="gua-card">
    <div class="sym">${g.sym}</div>
    <div class="name">${g.name}　·　${g.el}</div>
    <div class="meta">${g.meta}</div>
  </div>`).join('');
WX.forEach((w,i)=>{
  const a = -Math.PI/2 + i*(2*Math.PI/5);
  pos[w] = {x:cx+R*Math.cos(a), y:cy+R*Math.sin(a)};
});

// sheng arrows (outer pentagon, i -> i+1)
WX.forEach((w,i)=>{
  const a=pos[w], b=pos[WX[(i+1)%5]];
  state.svgHtml += `<path class="wx-arrow sheng" data-from="${w}" data-to="${WX[(i+1)%5]}" d="${arcPath(a,b,cx,cy,26)}"/>`;
});
// ke arrows (inner star, i -> i+2)
WX.forEach((w,i)=>{
  const a=pos[w], b=pos[WX[(i+2)%5]];
  state.svgHtml += `<path class="wx-arrow ke" data-from="${w}" data-to="${WX[(i+2)%5]}" d="${arcPath(a,b,cx,cy,-14,0.72)}"/>`;
});
WX.forEach(w=>{
  const p=pos[w];
  state.svgHtml += `<g class="wx-node" data-el="${w}" tabindex="0" role="button" aria-label="查看${w}的生克关系" transform="translate(${p.x},${p.y})">
    <circle r="22"/><text x="0" y="6" text-anchor="middle">${w}</text></g>`;
});
svg.insertAdjacentHTML('beforeend', state.svgHtml);
svg.querySelectorAll('.wx-node').forEach(node=>{
  node.addEventListener('click',()=>activateWxNode(node));
  // 键盘用户（Tab 聚焦 + Enter/空格触发）之前完全摸不到这个交互，纯 click 监听
  // 覆盖不到键盘操作，这里补上 keydown 处理，跟鼠标/触屏走同一套 activateWxNode 逻辑。
  node.addEventListener('keydown',(e)=>{
    if(e.key==='Enter' || e.key===' ' || e.key==='Spacebar'){
      e.preventDefault();
      activateWxNode(node);
    }
  });
});
dayGanzhiSelect.innerHTML = JIAZI60.map((d,i)=>`<option value="${i}">${d.label}</option>`).join('');
const dayLookupTimeInput = document.getElementById('dayLookupTime');
const calendarSettings = document.querySelector('.calendar-settings');
const castTimeValue = document.getElementById('castTimeValue');
function renderCastTimeChoice() {
  const dayLabel = dayGanzhiSelect.selectedOptions[0]?.textContent;
  castTimeValue.textContent = state.daySelectionMode === 'date' ? dayLookupDateInput.value
    : state.daySelectionMode === 'manual' ? `日柱 · ${dayLabel}` : '此刻';
}
function resetCastCalendar() {
  state.knownCastDate = null;
  state.daySelectionMode = 'auto';
  dayLookupDateInput.value = '';
  dayLookupTimeInput.value = '';
  dayGanzhiSelect.value = String(getTodayJiaziIndex());
  renderCastTimeChoice();
}

// ---- 年月时柱/日期显示要用哪个"时刻"算：默认是null，表示用renderPlate()里现取的
// "现在"（正常摇卦场景）；只有下面"按公历日期反查日柱"成功命中之后，才会把那个具体日期
// 存进来，让年月时柱和日期显示也对上那次反查的真实日期，而不是"现在"——
// 这样AI断卦时用到的月柱（月建定旺相休囚死）才是那个历史卦例真正的月柱，不是复盘当天的。
// 只要用户之后没有手动去改日柱下拉框，这个关联就一直有效；一旦手动改了下拉框
// （见下面dayGanzhiSelect的change监听），就清空退回"现在"——因为单选一个干支
// 本身是模糊的（六十天一轮回，没法反推唯一对应哪一天），没法再关联到具体日期。


dayGanzhiSelect.addEventListener('change', ()=>{
  state.knownCastDate=null;state.daySelectionMode='manual';dayLookupDateInput.value='';dayLookupTimeInput.value='';
  renderCastTimeChoice();
});
if(dayLookupDateInput){
  dayLookupDateInput.addEventListener('change', ()=>{
    const v = dayLookupDateInput.value; // "YYYY-MM-DD"
    if(!v){resetCastCalendar();return;}
    const [y,m,d] = v.split('-').map(Number);
    if(!y || !m || !d) return;
    const picked = new Date(y, m-1, d); // 按本地日历日期算，跟getTodayJiaziIndex(new Date())默认走同一套时区口径
    // 用JS赋值.value不会触发上面dayGanzhiSelect的'change'监听（那个监听只认用户手动在下拉框里
    // 选选项这种真实交互），所以这里设置knownCastDate不会被自己刚改的下拉框清空。
    dayGanzhiSelect.value = String(getTodayJiaziIndex(picked));
    state.knownCastDate = picked; state.daySelectionMode='date';
    const time=dayLookupTimeInput.value;if(time){const [h,min]=time.split(':').map(Number);state.knownCastDate.setHours(h,min);}
    renderCastTimeChoice();
    showToast(`已按 ${v} 反查并选中日柱：${JIAZI60[getTodayJiaziIndex(picked)].label}`);
  });
}

dayLookupTimeInput.addEventListener('change',()=>{
  if(state.knownCastDate){const [h,m]=(dayLookupTimeInput.value||'00:00').split(':').map(Number);state.knownCastDate.setHours(h,m,0,0);}
});


castBtn.addEventListener('click', async (event)=>{
  if(castBtn.disabled) return;
  castBtn.disabled=true;
  if(!(await guardBeforeCast())) { castBtn.disabled=false; return; }
  document.querySelector('.physics-inline .physics-close')?.click();
  const modeButtons=castModeToggle.querySelectorAll('.mode-btn');
  modeButtons.forEach(button=>{button.disabled=true;});
  // 物理投掷完成六爻后才调用 renderPlate；期间锁定其他起卦和解读入口。
  // 这期间 castStore.legacy/lastCastQuestion 还停在"上一卦"。这段时间如果去点"AI解读"
  // /"输出提示词"，读到的就是即将被替换掉的旧卦；如果去点"线下摇卦·生成排盘"，动画结束时
  // 系统摇出的新卦又会把手动填的排盘直接覆盖掉——所以动画期间把这几个按钮一并锁住。
  manualCastBtn.disabled = true;
  interpretBtn.disabled = true;
  promptBtn.disabled = true;
  const readingLocks = ['readingFollowApi', 'readingFollowExport', 'readingClear', 'readingImport'].map(id => document.getElementById(id)).filter(Boolean);
  readingLocks.forEach(node => { node.disabled = true; });
  try{
    const cast = castPace.value === 'quick' ? performQuickCast : performCast;
    await cast({ clearQuestionOnCommit: !!castStore.legacy }, event);
  }catch(e){
    showToast(e.message, e.name === 'AbortError' ? 'info' : 'error');
  }finally{
    castBtn.disabled=false;
    modeButtons.forEach(button=>{button.disabled=false;});
    manualCastBtn.disabled = false;
    interpretBtn.disabled = false;
    promptBtn.disabled = false;
    readingLocks.forEach(node => { node.disabled = false; });
  }
});
buildManualLinesUI();

const modeSettings = castModeToggle.closest('details');
const modeSummary = document.getElementById('castModeTile');
const castPace = document.getElementById('castPace');
const castModeValue = document.getElementById('castModeValue');
const castModeChoices = [...castModeToggle.querySelectorAll('.mode-btn')];
function renderCastModeChoice() {
  for (const choice of castModeChoices) {
    const selected = choice.dataset.mode === state.castMode &&
      (state.castMode === 'manual' || choice.dataset.pace === castPace.value);
    choice.setAttribute('aria-pressed', String(selected));
    if (selected) castModeValue.textContent = choice.querySelector('strong').textContent;
  }
}
castPace.addEventListener('change', renderCastModeChoice);
modeSettings.parentElement.addEventListener('keydown', event => {
  const opened = event.target.closest('details[open]');
  if (opened && event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('.select-menu')) {
    event.preventDefault();
    opened.open = false;
    opened.querySelector('summary').focus({ preventScroll: true });
  }
});

castModeToggle.addEventListener('click', (e)=>{
  const btn = e.target.closest('.mode-btn');
  if(!btn) return;
  if(btn.dataset.mode==='manual') document.querySelector('.physics-inline .physics-close')?.click();
  state.castMode = btn.dataset.mode;
  const manual = state.castMode === 'manual';
  if (!manual) castPace.value = btn.dataset.pace;
  renderCastModeChoice();
  systemCastPanel.hidden = manual;
  setAccordion(manualCastPanel, manual);
  manualCastBtn.hidden = !manual;
  if (!manual) {
    modeSettings.open = false;
    modeSummary.focus({ preventScroll: true });
    if (plateWrap.querySelector('.manual-preview-partial, .manual-preview-complete')) plateWrap.innerHTML = emptyPlateMarkup;
  }
  // 切到"线下摇卦"时顺手刷新一次预览——但只在右边此刻还没有一份"摇卦/生成排盘"摇出来的
  // 真实结果时才刷（判断依据：.plate下唯一的子元素还是最初的占位提示文字，或者就是
  // 我们自己这份预览本身）。如果右边正摆着一份真实结果，说明用户是切过去核对/对比的，
  // 不该被一次单纯的切标签页动作顶掉；真要重填，用户改动某一个下拉框（上面的change
  // 监听）就会顶替它，那才是"我要重新填一次"的明确信号。
  if(state.castMode === 'manual' && plateWrap.querySelector('.placeholder, .manual-preview-partial, .manual-preview-complete')){
    renderManualPreview();
  }
});

manualCastBtn.addEventListener('click', async ()=>{
  if (!validateManualLines()) return;
  // 修正录入的特例：上一卦本来就是手动填的、问题也没换，
  // 说明大概率是填错了某一爻想改——现实中的摇卦只发生了一次，
  // 重新生成排盘只是数据修正，不算重新起卦，不受"一事不问二卦"拦截。
  // 但注意：这里只豁免"同一件事"的判定，不豁免频率限制——
  // 否则只要一直把问题框留空、反复改六爻选项点"生成排盘"，就能绕开
  // 10分钟最多3次的频率限制无限重摇，跟系统摇卦模式的规矩不一致。
  // 所以修正录入依然要占用一次摇卦名额（logCastEvent），只是跳过"是否同一件事"的比对。
  const currentQuestion = questionInput ? questionInput.value.trim() : '';
  const sameQuestion = castStore.legacy &&
    (currentQuestion === '' || isSameQuestion(currentQuestion, castStore.question || ''));
  if(castStore.legacy && castStore.legacy.source === 'manual' && sameQuestion){
    if (!checkCastQuota()) return;
    logCastEvent();
    performManualCast(true);
    return;
  }
  if(!(await guardBeforeCast())) return;
  performManualCast(false);
});

// Start with the tool; help remains available without blocking first use.
switchTab('caster');
onboardCloseBtn.addEventListener('click', ()=>{
  safeSetItem(ONBOARD_KEY, '1');
  closeOnboard();
});
helpFab.addEventListener('click', openOnboard);
if(onboardScroll){
  onboardScroll.addEventListener('scroll', updateOnboardFade);
  // 横竖屏切换/窗口尺寸变化可能让内容从"需要滚动"变成"一屏放得下"（或反过来），
  // 跟着重新算一次，不然提示可能在不该出现的时候还留着。
  window.addEventListener('resize', updateOnboardFade);
}
bindCharCounter(questionInput, questionCharCounter, 500);
bindCharCounter(document.getElementById('readingFollow'), followUpCharCounter, 500);
stopGenBtn.addEventListener('click', ()=>{
  if(state.activeAbortController){
    state.activeAbortController.abort();
    stopGenBtn.disabled = true; // 点一下就禁用，避免中断过程中重复点击
  }
});
fillPriceOverrideInputs();

savePriceOverrideBtn.addEventListener('click', ()=>{
  const pick = (el) => {
    const v = parseFloat(el.value);
    return Number.isFinite(v) && v >= 0 ? v : undefined;
  };
  const filled = { hit: pick(priceHit), miss: pick(priceMiss), output: pick(priceOutput) };
  Object.keys(filled).forEach(k => filled[k] === undefined && delete filled[k]);
  if(Object.keys(filled).length === 0){
    clearPriceOverride();
    showToast('没填任何单价，已恢复用内置默认值');
  }else{
    // 填的按"闲时"单价存；高峰单价 = 闲时 ×2（官方峰谷倍率），自动换算好一起存，不用用户再填一遍。
    const peakFilled = {};
    Object.keys(filled).forEach(k => { peakFilled[k] = filled[k] * 2; });
    savePriceOverride({ offpeak: filled, peak: peakFilled });
    showToast('单价已保存（按闲时价填写，高峰价已自动×2换算），之后的计费会按新单价估算');
  }
});

resetPriceOverrideBtn.addEventListener('click', ()=>{
  clearPriceOverride();
  fillPriceOverrideInputs();
  showToast('已恢复内置默认单价');
});
if(gotoAiTabBtn){
  gotoAiTabBtn.addEventListener('click', ()=>{
    switchTab('ai');
    questionInput.focus({preventScroll:true});
    if (workbenchOpen()) questionInput.scrollIntoView({block:'nearest', behavior:'instant'});
  });
}
document.getElementById('viewCurrentCastBtn').addEventListener('click', ()=>{
  if (workbenchOpen()) { focusWorkbenchPlate(); return; }
  switchTab('caster');
  if (!plateWrap.querySelector('table')) renderPlateFromCastData(castStore.canonical, castStore.question, castStore.time);
  const summary = document.getElementById('castSummary');
  summary.focus({preventScroll:true});
  summary.scrollIntoView({block:'start',behavior:'instant'});
});
let plateArrivalTimer = 0;
let plateArrivalTarget = null;
document.getElementById('readingTurns').addEventListener('click', event => {
  const chip = event.target.closest('.reading-line-chip');
  if (!chip || workbenchOpen() || chip.dataset.cast !== castStore.canonical?.meta.cast_id) return;
  document.getElementById('viewCurrentCastBtn').click();
  const view = plateWrap.querySelector('table').getClientRects().length ? 'tbody > tr' : '.plate-cards > .plate-card';
  const line = plateWrap.querySelectorAll(view)[6 - Number(chip.dataset.line)];
  if (!line) return;
  line.tabIndex = -1;
  line.focus({preventScroll:true});
  line.scrollIntoView({block:'center',behavior:'instant'});
  clearTimeout(plateArrivalTimer);
  plateArrivalTimer = 0;
  if (plateArrivalTarget) {
    plateArrivalTarget.classList.remove('is-arrival-highlight');
    plateArrivalTarget = null;
  }
  if (!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
    line.classList.add('is-arrival-highlight');
    plateArrivalTarget = line;
    plateArrivalTimer = setTimeout(() => {
      line.classList.remove('is-arrival-highlight');
      if (plateArrivalTarget === line) plateArrivalTarget = null;
      plateArrivalTimer = 0;
    }, 900);
  }
});
document.getElementById('newCastBtn').addEventListener('click', ()=>{
  if (workbenchOpen() && !document.getElementById('caster').classList.contains('active')) switchTab('caster', {animate:false});
  if (state.castMode === 'manual') modeSettings.open = true;
  document.querySelector('.question-composer').scrollIntoView({block:'start',behavior:'instant'});
  document.getElementById(state.castMode === 'manual' ? 'manualLine0-trigger' : 'castQuestionInput')
    .focus({preventScroll:true});
});
['copy','cut','contextmenu'].forEach(evt=>{
  apiKeyInput.addEventListener(evt, e=>{
    if(apiKeyInput.readOnly) e.preventDefault();
  });
});

initializeProviderSettings();

// 初始化设置区域显示值
{
  const existingKey = loadApiKey();
  if(existingKey){ lockApiKeyInput(existingKey); } else { unlockApiKeyInput(); }
  updateApiKeyStatus();
}
styleSelect.value = loadStyleChoice();
customStyleInput.value = loadCustomStyle();
customStyleWrap.style.display = (styleSelect.value === 'custom') ? 'block' : 'none';
roleSelect.value = loadRoleChoice();
customRoleInput.value = loadCustomRole();
customRoleWrap.style.display = (roleSelect.value === 'custom') ? 'block' : 'none';
roleHint.textContent = ROLE_HINTS[roleSelect.value] || '';
roleSelect.addEventListener('change', ()=>{
  saveRoleChoice(roleSelect.value);
  customRoleWrap.style.display = (roleSelect.value === 'custom') ? 'block' : 'none';
  roleHint.textContent = ROLE_HINTS[roleSelect.value] || '';
});
customRoleInput.addEventListener('input', ()=>{
  saveCustomRole(customRoleInput.value);
});
effortSelect.value = loadEffortChoice();
effortSelect.addEventListener('change', ()=>{ saveEffortChoice(effortSelect.value); });
modelSelect.value = loadModelChoice();
modelSelect.addEventListener('change', ()=>{
  saveModelChoice(modelSelect.value);
  refreshPriceOverridePlaceholders();
});

let settingsScrollStyle = '';
let settingsTrigger = toggleSettingsBtn;
const headerSettingsBtn = document.getElementById('openSettingsBtn');
const settingsSheet = bindSheet(aiSettings);
function openSettings(trigger = toggleSettingsBtn, focusTarget = document.getElementById('closeSettingsBtn')) {
  settingsTrigger = trigger;
  trigger.focus({preventScroll:true});
  if (!aiSettings.open) {
    settingsScrollStyle = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
  }
  document.getElementById('settingsFeedback').textContent = '';
  settingsSheet.open();
  toggleSettingsBtn.setAttribute('aria-expanded', 'true');
  headerSettingsBtn.setAttribute('aria-expanded', 'true');
  focusTarget.focus({preventScroll:true});
}
const closeSettings = settingsSheet.close;
toggleSettingsBtn.addEventListener('click', ()=>{
  if (aiSettings.open) { closeSettings(); return; }
  openSettings();
});
headerSettingsBtn.addEventListener('click', () => openSettings(headerSettingsBtn));
document.getElementById('closeSettingsBtn').addEventListener('click', closeSettings);
bindSheetGrip(aiSettings, closeSettings);
aiSettings.addEventListener('close', ()=>{
  document.documentElement.style.overflow = settingsScrollStyle;
  toggleSettingsBtn.setAttribute('aria-expanded', 'false');
  headerSettingsBtn.setAttribute('aria-expanded', 'false');
  settingsTrigger.focus({preventScroll:true});
});
aiSettings.addEventListener('click', event=>{
  const rect=aiSettings.getBoundingClientRect();
  if(event.target===aiSettings && (event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom)) closeSettings();
});

saveKeyBtn.addEventListener('click', ()=>{
  if(apiKeyInput.readOnly){
    showToast('已经保存过了，要换Key的话先点"清除 Key"', 'error');
    return;
  }
  const v = apiKeyInput.value.trim();
  if(!v){ showToast('Key 不能为空', 'error'); return; }
  saveApiKey(v);
  lockApiKeyInput(v);
  updateApiKeyStatus();
  showToast('Key 已保存在本机浏览器', 'success');
});

clearKeyBtn.addEventListener('click', ()=>{
  clearApiKey();
  unlockApiKeyInput();
  updateApiKeyStatus();
  apiKeyInput.focus();
  showToast('Key 已清除，可以重新粘贴新的了');
});

historyList.addEventListener('click', async (e)=>{
  const actionEl = e.target.closest('[data-action]');
  if(!actionEl) return;
  const item = e.target.closest('.history-item');
  const id = item?.dataset.id;
  if(actionEl.dataset.action === 'toggle'){
    item.classList.toggle('expanded');
    actionEl.setAttribute('aria-expanded', String(item.classList.contains('expanded')));
    setAccordion(item.querySelector('.history-fold'), item.classList.contains('expanded'));
  }else if(actionEl.dataset.action === 'delete'){
    actionEl.focus({preventScroll:true});
    if(!(await showConfirm('删除这条解读记录？删除后无法恢复。已保存的判断登记与结果反馈会保留，可在「判断登记」中导出。',{title:'删除记录',okText:'删除',cancelText:'保留'}))) return;
    const list = loadHistory().filter(r => String(r.id) !== id);
    if(!saveHistory(list)){showToast('删除失败，请稍后再试','error');return;}
    document.dispatchEvent(new CustomEvent('history:deleted',{detail:{id}}));
    renderHistory();
    showToast('已删除这条记录');
  }
});

clearHistoryBtn.addEventListener('click', async ()=>{
  if(!loadHistory().length) return;
  clearHistoryBtn.focus({preventScroll:true});
  const ok = await showConfirm('确定清空全部历史记录和累计统计吗？此操作不可撤销。已保存的判断登记与结果反馈会保留，可在「判断登记」中导出。', {
    title: '清空历史记录', okText: '清空', cancelText: '取消'
  });
  if(!ok) return;
  if(!saveHistory([])){showToast('清空失败，请稍后再试','error');return;}
  document.dispatchEvent(new CustomEvent('history:deleted',{detail:{all:true}}));
  clearLifetimeStats(); // 确认弹窗里说的是"清空历史记录和累计统计"，累计统计现在存在独立计数器里，这里得一并清掉
  renderHistory();
  renderStats();
  showToast('历史记录已清空');
});

renderStats();

// 摇卦配额提示：页面一打开先渲染一次；配额是10分钟滑动窗口，就算用户什么都不点，
// 名额也会随时间自动恢复，所以额外开一个定时器每30秒刷新一次，不然"已用完"的提示
// 会一直停在页面刚打开时的状态，看不出窗口已经过去、其实可以再摇了。
// 顺带在页面重新回到前台时也刷新一次，覆盖"切到别的标签页/锁屏放了一会儿再回来"这种
// 定时器在后台被浏览器节流、没按时触发的情况。
renderCastQuota();
setInterval(renderCastQuota, 30000);
document.addEventListener('visibilitychange', ()=>{
  if(document.visibilityState === 'visible') renderCastQuota();
});

// ---- 跨标签页同步：如果同时开了两个标签页用这个工具（比如手机和电脑各开一个，或者
// 电脑上开了两个标签），每个标签页的 currentConversation/currentHistorySessionId 都是
// 各自独立的内存状态，互相不知道对方的存在。这里只做"只读视图跟着刷新"这一层——
// 另一个标签页写了 localStorage，这个标签页的历史面板/统计条/配额提示如果正显示着，
// 就跟着重新读一遍，不会一直停留在打开这个标签页那一刻的旧数据。
// 注意：这解决的是"看到的是过期数据"，不是"两个标签页同时各自摇卦/追问时数据互相覆盖"
// 那种更底层的写入竞态——本站所有历史记录的写入本来就是"读最新的 localStorage → 改 → 存回"
// 这种前后紧挨着、中间没有await的同步操作，两个标签页真的在同一毫秒内各自完成一整套
// 读改存、彼此的写入穿插进对方那两步之间——这种概率极低，没有为这个再引入更重的
// 跨标签锁机制，权衡下来不划算。
// storage 事件只会在"别的标签页/窗口"修改了 localStorage 时触发，当前这个标签页自己的
// 修改不会触发给自己，所以不用担心跟本页面自己的 renderHistory()/renderStats() 调用重复触发。
window.addEventListener('storage', (e)=>{
  // e.key 为 null 通常是别的标签页调用了 localStorage.clear()，这种整体清空的情况也一并刷新。
  if(e.key === null || e.key === LS_KEY_HISTORY || e.key === LS_KEY_LIFETIME_STATS){
    renderStats();
    if(historyPanel.classList.contains('open')) renderHistory();
  }
  if(e.key === null || e.key === LS_KEY_CAST_LOG){
    renderCastQuota();
  }
});

// Reset only the active workspace; history, settings and cast quota remain saved.
initializeReading();
const readingQuestionStatus = document.getElementById('readingQuestionStatus');
questionInput.addEventListener('input', () => {
  readingQuestionStatus.textContent = '';
  questionInput.removeAttribute('aria-invalid');
  if (questionInput.value) workspaceResetNotice.hidden = true;
});
const emptyPlateMarkup = document.querySelector('#plateWrap .placeholder')?.outerHTML || '';
function resetEntryDrafts() {
  state.activeAbortController?.abort();
  document.querySelector('.physics-dialog .physics-close')?.click();
  resetConversation();
  castStore.canonical = null; castStore.question = ''; castStore.time = null;
  resetCastCalendar();
  modeSettings.open = false;
  calendarSettings.open = false;
  workspaceResetNotice.hidden = true;
  workspaceResetNotice.textContent = '';
  hidePromptExportBoxes();
  state.lastExportCastText = null; state.lastExportQuestion = null;
  for (const id of ['questionInput', 'readingFollow', 'readingPaste', 'readingPrompt']) {
    const input = document.getElementById(id);
    if (input) { input.value = ''; input.dispatchEvent(new Event('input')); }
  }
  resetManualLines();
  plateWrap.innerHTML = emptyPlateMarkup;
  document.getElementById('coinLog').replaceChildren();
  aiStatus.textContent = '';
  document.getElementById('readingStatus').textContent = '';
  syncSelects();
  window.updateCurrentCastStatus();
}
initializePlateShare();
resetEntryDrafts();
const sharedPlate = decodePlateShare(location.search);
if (sharedPlate) renderPlate(sharedPlate.lines.map(lineFromSum), 'shared', sharedPlate.time);
window.addEventListener('pageshow', event => {
  if (!sharedPlate || event.persisted) resetEntryDrafts();
});
// Brief background visits preserve work; 30 minutes away starts a fresh workspace.
let hiddenAt = null;
const RETURN_RESET_MS = 30 * 60 * 1000;
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState === 'hidden') hiddenAt = Date.now();
  else if(hiddenAt !== null) {
    const expired = Date.now() - hiddenAt >= RETURN_RESET_MS;
    hiddenAt = null;
    if(expired) {
      resetEntryDrafts();
      workspaceResetNotice.hidden = false;
      workspaceResetNotice.textContent = '离开已满 30 分钟，已恢复空白工作台，卦簿记录仍保留。';
    }
  }
});

styleSelect.addEventListener('change', ()=>{
  saveStyleChoice(styleSelect.value);
  customStyleWrap.style.display = (styleSelect.value === 'custom') ? 'block' : 'none';
});

customStyleInput.addEventListener('input', ()=>{
  saveCustomStyle(customStyleInput.value);
});

function readQuestionForReading() {
  const question = questionInput.value.trim();
  if (!question) {
    readingQuestionStatus.textContent = '请先填写想问的问题。';
    questionInput.setAttribute('aria-invalid', 'true');
    questionInput.focus();
    return null;
  }
  return question;
}

interpretBtn.addEventListener('click', async (event) => {
  if (isOffline()) { aiStatus.textContent = offlineMessage; return; }
  const question = readQuestionForReading();
  if (!question) return;
  const provider = activeProvider();
  if (!providerReady(provider)) {
    openSettings(interpretBtn, provider.id === 'deepseek' ? apiKeyInput : document.getElementById('providerKey'));
    return;
  }
  const physicalInput = castInputFromEvent(event);

  let backgroundSearch = null;
  try { backgroundSearch = selectedBackground(question); } catch (e) { showToast(e.message, 'error'); return; }
  interpretBtn.disabled = true;
  castBtn.disabled = true;
  manualCastBtn.disabled = true;
  resetConversation();
  hidePromptExportBoxes();

  try {
    const ADOPT_WINDOW_MS = 10 * 60 * 1000;
    if (castStore.legacy && !(castStore.question || '').trim()
       && (castStore.canonical.meta.source === 'shared' || Date.now() - (castStore.time || 0) <= ADOPT_WINDOW_MS)) {
      castStore.question = question;
    }
    const questionChanged = !!castStore.legacy && !isSameQuestion(question, castStore.question || '');
    let shouldRecast = !castStore.legacy;

    if (castStore.legacy && questionChanged) {
      const userSaysNewEvent = await showConfirm(
        `这次问题和上一卦提问的文字不完全一样：\n\n上一卦问的：${castStore.question}\n这次写的：${question}\n\n是同一件事换个说法/继续追问，还是确实换了件不相关的新事？`,
        { title: '是同一件事，还是换新事了？', okText: '换新事了，重摇', cancelText: '同一件事，不重摇' }
      );
      if (userSaysNewEvent) {
        shouldRecast = true;
      } else {
        castStore.question = question;
        showToast('沿用上一卦解读', 'info');
      }
    }

    if (shouldRecast) {
      if (!(await guardBeforeCast({ skipCastConfirm: true, background: true }))) {
        interpretBtn.disabled = false;
        return;
      }
      aiStatus.textContent = '正在后台起卦…';
      await performBackgroundCast(physicalInput, (done, total) => { aiStatus.textContent = `正在后台起卦 · ${done}/${total} 爻`; });
      castBtn.disabled = true;
    }

    aiStatus.textContent = '正在准备解读…';
    await startReading(castStore.canonical, 'api', { backgroundSearch });
    aiStatus.textContent = '';
  } catch (e) {
    const msg = isOffline() ? offlineMessage : e.message || '出错了，再试一次';
    aiStatus.textContent = msg;
    showToast(msg, 'error', 5000);
  } finally {
    interpretBtn.disabled = false;
    castBtn.disabled = false;
    manualCastBtn.disabled = false;
  }
});

promptBtn.addEventListener('click', async (event) => {
  if (interpretBtn.disabled) {
    showToast('"AI 解读"正在进行中，请稍等它结束', 'error');
    return;
  }
  const question = readQuestionForReading();
  if (!question) return;
  const physicalInput = castInputFromEvent(event);

  let backgroundSearch = null;
  try { backgroundSearch = selectedBackground(question); } catch (e) { showToast(e.message, 'error'); return; }
  promptBtn.disabled = true;
  interpretBtn.disabled = true;
  castBtn.disabled = true;
  manualCastBtn.disabled = true;

  try {
    const ADOPT_WINDOW_MS = 10 * 60 * 1000;
    if (castStore.legacy && !(castStore.question || '').trim()
       && (castStore.canonical.meta.source === 'shared' || Date.now() - (castStore.time || 0) <= ADOPT_WINDOW_MS)) {
      castStore.question = question;
    }
    const questionChanged = !!castStore.legacy && !isSameQuestion(question, castStore.question || '');
    let shouldRecast = !castStore.legacy;

    if (castStore.legacy && questionChanged) {
      const userSaysNewEvent = await showConfirm(
        `这次问题和上一卦提问的文字不完全一样：\n\n上一卦问的：${castStore.question}\n这次写的：${question}\n\n是同一件事换个说法/继续追问，还是确实换了件不相关的新事？`,
        { title: '是同一件事，还是换新事了？', okText: '换新事了，重摇', cancelText: '同一件事，不重摇' }
      );
      if (userSaysNewEvent) {
        shouldRecast = true;
      } else {
        castStore.question = question;
        showToast('沿用上一卦排盘生成提示词');
      }
    }

    if (shouldRecast) {
      if (!(await guardBeforeCast({ skipCastConfirm: true, background: true }))) {
        return;
      }
      aiStatus.textContent = '正在后台起卦…';
      await performBackgroundCast(physicalInput, (done, total) => { aiStatus.textContent = `正在后台起卦 · ${done}/${total} 爻`; });
    }

    await startReading(castStore.canonical, 'external', { backgroundSearch });
    aiStatus.textContent = '';
  } catch (e) {
    showToast(e.message || '生成提示词时出错了，再试一次', 'error', 5000);
  } finally {
    promptBtn.disabled = false;
    interpretBtn.disabled = false;
    castBtn.disabled = false;
    manualCastBtn.disabled = false;
  }
});
}
