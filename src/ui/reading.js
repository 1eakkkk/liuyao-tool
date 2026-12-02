import { showWorkbenchReading } from './workbench.js';
import { createReadingSession, prepareSelectedReadingTurn as prepareReadingTurn, appendReadingTurn, serializeReadingSession, readingExport } from '../ai/output/session.js';
import { activeProvider, COMPATIBLE_BILLING, providerDisplayName, providerIdentity } from '../ai/provider.js';
import { callReading } from '../ai/output/client.js';
import { renderOutputResult } from '../ai/output/view.js';
import { castStore } from '../app/cast-store.js';
import { safeSetItem, safeRemoveItem } from '../storage/local.js';
import { clearActiveConversationStorage } from '../storage/conversation.js';
import { copyTextToClipboard } from './helpers.js';
import { state } from '../app/state.js';
import { loadStyleChoice, loadCustomStyle } from '../storage/settings.js';
import { archiveReading, readingHistoryText } from '../storage/reading-history.js';
import { renderHistory } from './history-view.js';
import { loadHistory } from '../storage/history.js';
import { canRegister } from '../storage/judgment-registration.js';
import {initializeBackground,selectedBackground,clearBackground} from './background.js';
import {readingAvailability} from '../ai/output/availability.js';
import {isOffline,offlineMessage} from '../pwa/connectivity.js';

const KEY = 'liuyao_structured_reading_v1';
let session = null, pending = null, busy = false, epoch = 0;
let renderedSession = null;
const readingProviders = new WeakMap();
let availabilityNotice = null;
const el = id => document.getElementById(id);
export const readingSelected = () => el('readingMode')?.value === 'structured';
function status(text, completed = false) {
  el('readingStatus').textContent = text;
  el('readingStatus').classList.toggle('reading-status-complete', completed);
}
function persist() {
  if (!session) return;
  if (!safeSetItem(KEY, serializeReadingSession(session, pending?.question ?? null))) status('回复已保留在页面，但本地保存失败；请复制对话留存。');
  if (!archiveReading(session, pending)) status('历史记录保存失败，请复制对话留存。');
  renderHistory();
  const record = loadHistory().find(item => item.id === session.historyId);
  el('readingRegistration').hidden = !record || !canRegister(record);
  el('openReadingRegistrationBtn').dataset.historyId = session.historyId;
}

function decorateReading(result, turn, castId) {
  const analysis = result.querySelector('.reading-analysis');
  if (!analysis || turn.result.status !== 'validated') return;
  const summary = analysis.querySelector('summary');
  const answer = turn.result.answer;
  const candidates = answer.yongshen_candidates;
  const ids = new Set([...answer.factors, ...candidates, ...answer.timing_candidates].flatMap(item => item.evidence_ids ?? []));
  const positions = new Set(candidates.flatMap(candidate => candidate.targets.map(target => target.line)));
  for (const entry of turn.context.evidence) {
    if (!ids.has(entry.id)) continue;
    if (entry.kind === 'program_fact') {
      const match = /^\/lines\/([0-5])(?:\/|$)/.exec(entry.path);
      if (match) positions.add(Number(match[1]) + 1);
    } else {
      for (const line of [entry.target?.line, entry.target?.related_line, entry.result.from?.line, entry.result.to?.line]) {
        if (Number.isInteger(line) && line >= 1 && line <= 6) positions.add(line);
      }
    }
  }
  if (positions.size) {
    const links = document.createElement('div');
    links.className = 'reading-line-links';
    links.setAttribute('role', 'group');
    links.setAttribute('aria-label', '关联爻位');
    for (const line of [...positions].sort((a,b) => a-b)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'reading-line-chip cite-pill';
      button.textContent = `第 ${line} 爻`;
      button.dataset.line = line;
      button.dataset.cast = castId;
      button.setAttribute('aria-pressed', 'false');
      links.append(button);
    }
    summary.after(links);
  }
  const boundary = [...analysis.children].find(child => child.querySelector(':scope > h3')?.textContent === '不确定性');
  if (boundary) {
    const details = document.createElement('details');
    details.className = 'reading-boundary';
    const label = document.createElement('summary');
    label.textContent = '边界说明';
    details.append(label, boundary);
    analysis.after(details);
  }
}

function useReadingCardLayout(result) {
  result.querySelector(':scope > h2')?.classList.add('reading-kicker');
  const lead = result.querySelector('.reading-lead');
  lead?.classList.add('conclusion-lead', 'balance-text', 'stagger-in');
  lead?.style.setProperty('--d', '2');
  result.querySelector(':scope > .reading-conclusion')?.classList.add('reading-prose');
  for (const details of result.querySelectorAll(':scope > details')) {
    const summary = details.querySelector(':scope > summary');
    const label = document.createElement('span');
    label.textContent = summary.textContent;
    const plus = document.createElement('span');
    plus.className = 'acc-plus';
    plus.setAttribute('aria-hidden', 'true');
    plus.textContent = '+';
    summary.classList.add('acc-trigger');
    summary.replaceChildren(label, plus);
    details.classList.add('acc-card');
    const expand = document.createElement('div');
    expand.className = 'accordion-expand';
    const inner = document.createElement('div');
    inner.className = 'accordion-inner';
    const body = document.createElement('div');
    body.className = 'acc-body';
    body.append(...[...details.childNodes].filter(node => node !== summary));
    inner.append(body);
    expand.append(inner);
    details.append(expand);
    const headings = body.querySelectorAll(':scope > section > h3');
    for (const [index, heading] of [...headings].entries()) {
      const number = document.createElement('span');
      number.className = 'num-pill';
      number.setAttribute('aria-hidden', 'true');
      number.textContent = String(index + 1).padStart(2, '0');
      heading.classList.add('reading-subhead');
      const text = document.createElement('span');
      text.textContent = heading.textContent;
      heading.replaceChildren(number, text);
    }
  }
}

function render() {
  const root = el('readingPanel'); root.hidden = !session;
  if (!session) return;
  const turnsRoot = el('readingTurns');
  if (renderedSession !== session) { turnsRoot.replaceChildren(); renderedSession = session; }
  // A limited observation that depends on unconfirmed real conditions keeps its notice
  // visible next to the generated answer, so the gap is never silently dropped.
  if(availabilityNotice?.kind==='conditions_unconfirmed'&&!el('readingAvailability')){
    el('readingPanel').hidden=false;
    el('readingStatus').after(availabilityNotice.element);
  }
  // Completed turns are immutable. Keep their nodes, disclosure states and focus during followups.
  for (const t of session.turns.slice(turnsRoot.childElementCount)) {
    const block = document.createElement('article');
    block.className = 'reading-block stagger-in';
    block.style.setProperty('--d', '1');
    const question = document.createElement('h3'); question.textContent = `问：${t.question}`;
    const result = document.createElement('div'); result.className = 'reading-body';
    renderOutputResult(result, t.result, t.context, { collapseFallback: true });
    decorateReading(result, t, session.canonical.meta.cast_id);
    block.append(question, result);
    if(t.result.status !== 'validated') {
      const copy=document.createElement('button'); copy.type='button'; copy.className='ai-btn ghost'; copy.textContent='复制原始回复';
      copy.addEventListener('click',async()=>{try{await copyTextToClipboard(t.raw);status('已复制原始回复。');}catch{status('复制失败，请展开原文手动复制。');}});
      block.append(copy);
    }
    if (t.result.answer?.answer && session.preferences) {
      const size = document.createElement('p'); size.className = 'reading-note';
      const count = [...t.result.answer.answer.replace(/\s/g,'')].length;
      const goal = {brief:'300–400 字',deep:'700–800 字',custom:'自定义篇幅'}[session.preferences.style];
      size.textContent = `正文约 ${count} 字 · 本次目标：${goal}（纯事实核对可简短；不含折叠依据）`;
      (result.querySelector('.reading-analysis') || block).append(size);
    }
    if (t.usage) {
      const usage = document.createElement('p'); usage.className = 'reading-note';
      if (t.usage.provider === 'compatible') {
        usage.textContent = `${t.usage.total === null ? '未返回用量' : `解读调用 ${t.usage.total} tokens`} · ${COMPATIBLE_BILLING}。`;
      } else {
        usage.textContent = t.usage.total == null ? '用量未收全，费用未知；以 DeepSeek 账单为准。' : `解读调用 ${t.usage.total} tokens · 约 ¥${t.usage.cost.toFixed(4)} · 以 DeepSeek 账单为准${t.context.input.background_search?' · 背景查询费用另计':''}`;
      }
      (result.querySelector('.reading-analysis') || block).append(usage);
    }
    useReadingCardLayout(result);
    turnsRoot.append(block);
  }
  el('readingExportArea').hidden = !pending;
  el('readingPrompt').value = pending ? readingExport(pending) : '';
  el('readingFollowArea').hidden = !session.turns.length || !!pending;
  el('readingPaste').value = '';
  el('readingComplete').checked = false;
  el('readingCopyAll').hidden=!session.turns.length;
  el('readingStorageNote').hidden=!session.turns.length&&!pending;
}
export function clearReading() {
  epoch++; session = null; pending = null; renderedSession = null;
  availabilityNotice = null;
  el('readingAvailability')?.remove();
  const registration = el('readingRegistration');
  registration.hidden = true;
  registration.open = false;
  safeRemoveItem(KEY);
  if (el('readingPanel')) { el('readingPanel').hidden = true; el('readingTurns').replaceChildren(); }
}
function buildAvailabilityNotice(capability,prepared){
  const root=el('readingPanel');root.hidden=false;
  const notice=document.createElement('section');notice.id='readingAvailability';notice.className='reading-availability';
  const heading=document.createElement('h2');heading.textContent=capability.title;
  const body=document.createElement('p');body.textContent=capability.message;
  const question=document.createElement('p');question.textContent=`你问的是：${prepared.question}`;
  const actions=document.createElement('div');actions.className='reading-availability-actions';
  const facts=document.createElement('details');facts.id='readingLocalFacts';
  const summary=document.createElement('summary');summary.textContent='查看已摇卦盘（无需 AI）';facts.append(summary);
  const list=document.createElement('ol');
  for(const line of prepared.context.input.C_canonical_cast.lines){
    const row=document.createElement('li');row.textContent=`第${line.position}爻：${line.relative} · ${line.branch}${line.element} · ${line.moving?'动爻':'静爻'}${line.is_shi?' · 世爻':''}${line.is_ying?' · 应爻':''}`;list.append(row);
  }
  facts.append(list);
  return {notice,heading,body,question,actions,facts};
}
function checkAvailability(prepared){
  el('readingAvailability')?.remove(); availabilityNotice=null;
  const capability=readingAvailability(prepared.context);
  if(!capability.blocked&&capability.kind!=='conditions_unconfirmed')return true;
  const parts=buildAvailabilityNotice(capability,prepared);
  // The third gap states what still has to be confirmed instead of asking for a verdict.
  if(capability.items?.length){
    const pending=document.createElement('ul');pending.id='readingAvailabilityItems';
    for(const item of capability.items){const row=document.createElement('li');row.textContent=item;pending.append(row);}
    parts.notice.append(parts.heading,parts.question,parts.body,pending);
  }else parts.notice.append(parts.heading,parts.question,parts.body);
  parts.notice.append(parts.facts,parts.actions);
  if(capability.blocked){
    const legacy=document.createElement('button');legacy.id='readingSwitchLegacy';legacy.type='button';legacy.className='ai-btn ghost';legacy.textContent='切换普通解读';
    legacy.addEventListener('click',()=>{el('readingMode').value='legacy';el('readingMode').dispatchEvent(new Event('change'));el('aiStatus').textContent='已切换普通解读。此模式不具备同等取法准入核对，内容仅供参考；点击 AI 解读或输出提示词后才会生成。';el('readModeTabs').querySelector('[data-value=legacy]').focus();});
    parts.actions.append(legacy);
    const note=document.createElement('p');note.className='reading-note';note.textContent='普通解读不具备同等取法准入核对；切换不会自动生成回复。';
    parts.notice.append(note);
  }else{
    const note=document.createElement('p');note.className='reading-note';note.textContent='本轮仍会生成有限观察；带“待核实”的作用条件不作为确定的支持或阻碍。';
    parts.notice.append(note);
  }
  availabilityNotice=capability.blocked?capability:{...capability,element:parts.notice};
  el('readingStatus').after(parts.notice);
  if(capability.blocked){
    el('readingExportArea').hidden=true;el('readingPrompt').value='';pending=null;
    el('readingCopyAll').hidden=!session.turns.length;
    el('readingStorageNote').hidden=!session.turns.length;
    status('本次未调用 AI，也未生成外部 AI 提示词；不产生解读调用费用。已有背景查询费用另计。');
    el('readingPanel').scrollIntoView({block:'nearest'});
    return false;
  }
  return true;
}
async function exclusive(work) {
  if (busy) return;
  busy = true;
  const controls = [...document.querySelectorAll('button,input,select,textarea')].filter(n => n.id !== 'stopGenBtn');
  const previous = controls.map(n => n.disabled); controls.forEach(n => { n.disabled = true; });
  try { await work(); } catch (e) { el('readingPanel').hidden = false; status(isOffline() ? offlineMessage : e.message || '操作失败，请稍后重试。'); }
  finally { controls.forEach((n, i) => { n.disabled = previous[i]; }); busy = false; el('readingMode').dispatchEvent(new Event('change')); }
}
async function request(prepared) {
  const activeSession = session, requestEpoch = epoch;
  const provider = activeProvider(), identity = providerIdentity(provider);
  const previous = readingProviders.get(session);
  if (previous && previous !== identity) throw Error('接口或模型已切换，请先重新开始解读，再继续追问。');
  const controller = new AbortController(); state.activeAbortController = controller;
  const timer = setTimeout(() => controller.abort('reading_timeout'), 180000);
  el('stopGenBtn').disabled = false; el('stopGenBtn').style.display = 'inline-flex';
  status(`正在调用 ${providerDisplayName(provider)} 生成结构化解读…`);
  try {
    const result = await callReading(prepared, controller.signal, { provider });
    if (epoch !== requestEpoch || session !== activeSession) return;
    readingProviders.set(session, identity);
    const turn = appendReadingTurn(session, prepared, result.raw, result.completed, 'api', result.usage,{completion:result.completion});
    pending = null; render();
    status(turn.result.status === 'validated' ? '解读已完成，格式与引用已核对。' : turn.result.readable_answer?'正文已显示；附带格式或引用尚未完整核对。':'回复未完成或未通过格式与引用核对，已保留原文；未自动重试。', turn.result.status === 'validated');
    persist();
  } finally {
    clearTimeout(timer); state.activeAbortController = null; el('stopGenBtn').style.display = 'none';
  }
}
export async function startReading(canonical, kind, options={}) {
  await exclusive(async () => {
    const backgroundSearch=Object.hasOwn(options,'backgroundSearch')?options.backgroundSearch:selectedBackground(canonical.question.text);
    clearReading();
    clearActiveConversationStorage(); state.currentConversation = null;
    for (const id of ['copyRow', 'followUpBox', 'promptOutputBox', 'promptExtraTools']) el(id).style.display = 'none';
    el('aiResult').textContent = ''; el('aiMeta').textContent = '';
    session = createReadingSession(canonical, {style: loadStyleChoice(), custom: loadCustomStyle().slice(0,2000)});
    const prepared = await prepareReadingTurn(session, canonical.question.text,{backgroundSearch});
    render();
    if(!checkAvailability(prepared))return;
    if (kind === 'api') await request(prepared);
    else { pending = prepared; render(); status('复制提示词给外部 AI，再贴回完整回复。刷新前请复制提示词；历史记录中保留本次导出。'); persist(); }
    const panel = el('readingPanel');
    if (kind !== 'api' || !showWorkbenchReading(panel)) panel.scrollIntoView({ block: 'nearest' });
  });
}
export function initializeReading() {
  initializeBackground();
  document.addEventListener('history:deleted', ({detail}) => {
    if (session && (detail.all || detail.id === session.historyId)) {
      session.historySuppressed = true; persist();
    }
  });
  const syncSettings = () => {
    const structured = readingSelected();
    const hideEffort = structured || activeProvider().id !== 'deepseek';
    for (const id of ['roleSelect','customRoleInput']) el(id).disabled = structured;
    el('effortSelect').disabled = hideEffort;
    el('roleSelect').closest('.settings-group').hidden = structured;
    el('customRoleWrap').hidden = structured;
    el('effortSelect').closest('.settings-group').hidden = hideEffort;
    el('styleSelect').closest('.settings-group').querySelector('.settings-group-title').textContent = '回复风格';
    el('structuredSettingsNote').hidden = !structured;
  };
  document.addEventListener('reading:reset', clearReading);
  el('readingMode').addEventListener('change', () => {
    syncSettings();
    el('readingModeNote').hidden = !readingSelected();
    el('readingPanel').hidden = !readingSelected() || (!session && !availabilityNotice);
  });
  const copy = (id, getText) => el(id).addEventListener('click', async () => {
    try { await copyTextToClipboard(getText()); status('已复制。'); } catch { status('自动复制失败，请选中文字手动复制。'); }
  });
  copy('readingCopyPrompt', () => el('readingPrompt').value);
  copy('readingCopyAll', () => session?.turns.map(t=>`问：${t.question}\n\n${readingHistoryText(t)}`).join('\n\n────────\n\n') || '');
  el('readingClear').addEventListener('click', () => { clearReading(); clearBackground(); status('已清空本次结构化解读。'); });
  el('readingImport').addEventListener('click', () => exclusive(async () => {
    if (!pending || !session) throw Error('请先生成本轮提示词。');
    if (!el('readingPaste').value.trim()) throw Error('请先贴回外部 AI 的回复。');
    if (!el('readingComplete').checked) throw Error('请确认已复制完整回复；未完成的内容不能视为完整解读。');
    const t = appendReadingTurn(session, pending, el('readingPaste').value, true, 'external',null,{allowEnvelope:true});
    pending = null; render();
    status(t.result.status === 'validated' ? '格式与引用核对通过。' : t.result.readable_answer?'正文已显示；附带格式或引用尚未完整核对。':'回复未完成或未通过格式与引用核对，已保留原文。', t.result.status === 'validated'); persist();
    showWorkbenchReading(el('readingPanel'));
  }));
  el('readingCancelExport').addEventListener('click', () => { pending = null; render(); persist(); status('已取消等待外部回复。'); });
  for (const [id, kind] of [['readingFollowApi', 'api'], ['readingFollowExport', 'external']]) {
    el(id).addEventListener('click', () => exclusive(async () => {
      if (kind === 'api' && isOffline()) { status(offlineMessage); return; }
      const q = el('readingFollow').value.trim();
      if (!session) throw Error('请先开始解读。');
      const prepared = await prepareReadingTurn(session, q);
      if(!checkAvailability(prepared))return;
      if (kind === 'api') await request(prepared);
      else { pending = prepared; render(); status('追问提示词已包含本卦与既有问答，请贴回本轮完整回复。'); persist(); }
      el('readingFollow').value = '';
    }));
  }
  document.addEventListener('ai-provider:change', syncSettings);
  syncSettings();
}
