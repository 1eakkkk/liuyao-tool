import { updatePlateSave } from './plate-display.js';
import { showToast } from './dialogs.js';
import { registrationHtml, registrationReviewList, renderRegistrationLibrary } from './judgment-registration.js';
import { normalizeLegacyCast, toLegacyCast } from '../core/normalize.js';
import { upgradeOverviewText } from '../core/overview.js';
import { buildGuaDiagramHtml, buildPlateCardsHtml, structLineToDiagram, PLATE_LEGEND_HTML } from './plate-markup.js';
import { boldDateHtml, boldPillarsHtml, copyTextToClipboard, formatTime, escapeHtml as esc } from './helpers.js';
import { pillarsAndKongText } from '../ai/formatter.js';
import { extractDirectionAndProse, tokenizeLineMentions } from '../ai/unified.js';
import { aiStats, historyList, historyEmpty, historyCount } from './dom.js';
import { loadHistory, loadLifetimeStats, historyTurnsOf } from '../storage/history.js';
import { buildDateDisplayText } from '../core/ganzhi.js';
import { feedbackHtml } from './outcome-feedback.js';
import { loadFeedback, OUTCOMES } from '../storage/outcome-feedback.js';
import { loadRegistrations } from '../storage/judgment-registration.js';
import { isUnavailableHistoryReply } from './history-scope.js';
import { mountPlateRules } from './plate-rule-view.js';

const el = id => document.getElementById(id);
const dialog = el('journalDialog');
const scroll = dialog.querySelector('.journal-body');
const search = el('aiHistorySearch');
const detail = el('journalDetail');
const tabs = el('journalTabs');
const tabButtons = [...tabs.querySelectorAll('[role=tab]')];
const panels = [el('journalReading'), el('journalPlate'), el('journalReview')];
const [reading, plate, review] = panels;
const more = el('journalMore');
const moreButton = el('journalMoreBtn');
const peek = el('journalLinePeek');
const filters = el('journalFilters');
const resetFilters = el('journalResetFilters');
const statuses = { pending: '待复盘', overdue: '已逾期', reviewed: '已有结果' };
const emptyMarkup = historyEmpty.innerHTML;
const drafts = new Map();
let records = [], filter = 'all', view = 'list', selected = null, tab = 'reading';
let listPosition, tabScroll = {}, peekButton = null;

function castFor(record) {
  const cast = record.cast;
  const canonical = cast?.canonical || (cast?.schema_version ? cast : null);
  if (canonical) {
    try { return toLegacyCast(canonical); } catch { return cast; }
  }
  return cast;
}

function guaNames(record) {
  const cast = record.cast;
  const hexagram = (cast?.canonical || cast)?.hexagram;
  return [hexagram?.primary?.name || cast?.guaName, hexagram?.changed?.name || cast?.bianGuaName].filter(Boolean);
}

function historyCastHtml(cast, ts) {
  if (!cast) return '<p class="hint">这条记录未保存卦盘。</p>';
  const lines = Array.isArray(cast.lines) ? cast.lines : [];
  const diagram = buildGuaDiagramHtml(lines.map(structLineToDiagram), cast.guaName, cast.bianGuaName);
  const date = cast.dateText || (ts ? buildDateDisplayText(new Date(ts)) : '');
  const pillars = pillarsAndKongText(cast) || (cast.ganzhi ? '日柱：' + cast.ganzhi : '');
  const calendar = pillars.split(/[\s　]+/).filter(Boolean).map(item => `<span>${boldPillarsHtml(esc(item))}</span>`).join('');
  return `<div class="history-cast">
    <div class="journal-plate-overview">
      ${diagram || `<h3>${esc([cast.guaName, cast.bianGuaName].filter(Boolean).join(' → '))}</h3>`}
      <p class="history-cast-head">${esc([cast.palaceText, cast.lowerUpperText].filter(Boolean).join(' · '))}</p>
      ${date ? `<p class="history-cast-head">${boldDateHtml(esc(date))}</p>` : ''}
      ${calendar ? `<div class="history-cast-head journal-pillars">${calendar}</div>` : ''}
      ${lines.length ? PLATE_LEGEND_HTML : ''}
    </div>
    <div class="plate-cards history-cast-lines">${buildPlateCardsHtml(lines, true)}</div>
    ${cast.overallTrendText ? `<p class="history-cast-head">${esc(upgradeOverviewText(cast.overallTrendText))}</p>` : ''}
  </div>`;
}

function renderStats(list = loadHistory()){
  updatePlateSave(list);
  if(!list.length){ aiStats.textContent = ''; return; }
  // tokens/费用改从终身计数器读（不受历史记录 HISTORY_MAX 裁剪影响，见 loadLifetimeStats 上方注释），
  // 卦数/问答轮数依然从当前历史列表现算——这两项本来就是"当前还留着的记录"的计数，
  // 语义上跟着列表走是对的，只有涉及真金白银的tokens/费用才必须是不会被裁没的终身总额。
  const lifetime = loadLifetimeStats();
  const totalRounds = list.reduce((s,r)=> s + historyTurnsOf(r).filter(t=>t.role==='assistant').length, 0);
  // "输出提示词"那条路径现在也会写历史，但它没调AI、不产生token/费用，混进"累计解读"的
  // 卦数里容易让人误以为都是AI解读；这里把"提示词导出"单独报个数，list.length依然是总条数。
  const promptCount = list.filter(r => r.type === 'prompt').length;
  const plates = list.filter(r => r.type === 'plate').length;
  const breakdown = promptCount || plates
    ? '（AI解读' + (list.length - promptCount - plates) + ' · 提示词导出' + promptCount + (plates ? ' · 仅存卦盘' + plates : '') + '）' : '';
  aiStats.innerHTML = `累计 <b>${list.length}</b> 卦${breakdown} · 问答共 <b>${totalRounds}</b> 轮 · 共 <b>${lifetime.tokens.toLocaleString()}</b> tokens · DeepSeek 已估算费用 <b>¥${lifetime.cost.toFixed(4)}</b>`;
}

function historyGroupLabel(ts, now = new Date()){
  const date = new Date(ts);
  if (!Number.isFinite(date.getTime())) return '更早';
  const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const today = startOfDay(now);
  const recordDay = startOfDay(date);
  if (recordDay.getTime() === today.getTime()) return '今天';
  const monday = new Date(today);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return recordDay >= monday && recordDay < today ? '本周' : '更早';
}

function answerHtml(record, turn, first, hasLines) {
  const raw = String(turn.text || '');
  const evidenceMarker = '\n\n以下为 AI 判断；格式与引用检查不代表预测正确。规则和其来源事实不重复计为依据。';
  const evidenceStart = record.readingMode === 'structured' ? raw.indexOf(evidenceMarker) : -1;
  const { directionLabel, prose } = extractDirectionAndProse(evidenceStart < 0 ? raw : raw.slice(0, evidenceStart));
  const body = isUnavailableHistoryReply(record, turn)
    ? '<p class="hint">旧版解读记录，保留当时的回复。</p>' : '';
  const content = hasLines ? tokenizeLineMentions(prose).tokens.map(({type, line, value}) => type === 'line'
    ? `<button type="button" class="history-line-mention" data-line="${line}" aria-controls="journalLinePeek" aria-expanded="false">${esc(value)}</button>`
    : esc(value)).join('') : esc(prose);
  return `<div class="history-turn history-turn-assistant reading-prose">
    <div class="journal-turn-header"><span class="history-turn-label">${first ? '首次解读' : '回复'}</span>${directionLabel ? `<span class="journal-direction">${esc(directionLabel)}</span>` : ''}</div>
    ${body}<div class="journal-prose">${content}</div>
    ${evidenceStart < 0 ? '' : `<details class="history-reading-evidence" data-view="evidence"><summary>查看依据与补充说明</summary><div class="journal-prose">${esc(raw.slice(evidenceStart).trim())}</div></details>`}
  </div>`;
}

function metadata(record) {
  if (record.type === 'plate') return '仅存卦盘，未调用 AI';
  if (record.type === 'prompt') return '仅导出提示词，未调用 AI';
  if (record.externalOnly) return record.readingMode === 'structured' ? '外部 AI 回复，本站未产生 API 费用' : '外部 AI 回复 · 未核对';
  const tokens = record.totalTokens == null ? '未返回用量' : `${record.totalTokens} token`;
  const cost = record.provider === 'compatible' ? '费用以服务商账单为准' : `约¥${(record.costYuan || 0).toFixed(4)}`;
  return [tokens, cost, record.roleLabel, record.styleLabel, record.effortLabel].filter(Boolean).join(' · ');
}

function registeredRows(history, registration, feedback) {
  const seen = new Set(history.map(r => String(r.id)));
  const extras = [];
  for (const { historyId, snapshot } of [...registration.entries, ...feedback.entries]) {
    if (seen.has(historyId)) continue;
    seen.add(historyId);
    extras.push({ id: historyId, ts: snapshot.readingAt, question: snapshot.question, text: snapshot.answer, cast: snapshot.cast, standalone: true });
  }
  return [...history, ...extras].sort((a, b) => b.ts - a.ts);
}

function captureDraft() {
  if (!detail.dataset.id) return;
  drafts.set(detail.dataset.id, [...review.querySelectorAll('input, select, textarea')].map(input =>
    [input.value, input.checked]));
}

function renderDetail(registration, feedback) {
  const record = selected;
  const cast = castFor(record);
  const turns = historyTurnsOf(record);
  const hasLines = Array.isArray(cast?.lines) && cast.lines.length === 6;
  detail.dataset.id = String(record.id);
  detail.castSnapshot = record.cast;
  let count = 0, first = true;
  reading.innerHTML = `<h3 class="journal-question">${esc(turns[0]?.text || record.question || '未填写问题')}</h3>
    ${turns.slice(1).map(turn => {
      if (turn.role === 'user') return `<section class="history-turn history-turn-user"><h4>第 ${++count} 次追问</h4><div>${esc(turn.text || '')}</div></section>`;
      const result = answerHtml(record, turn, first, hasLines);
      first = false;
      return result;
    }).join('')}
    ${first ? '<p class="hint">这条记录尚未保存解读。</p>' : ''}
    ${record.standalone ? '' : `<details class="journal-record-meta"><summary>记录信息</summary><p class="history-item-meta">${esc(metadata(record))}</p>
      ${record.roleCustomText ? `<p>当时的自定义人设：${esc(record.roleCustomText)}</p>` : ''}
      ${record.styleCustomText ? `<p>当时的自定义风格：${esc(record.styleCustomText)}</p>` : ''}</details>`}`;
  plate.replaceChildren();
  if (record.standalone) {
    const saved = feedback.entries.find(entry => entry.historyId === String(record.id));
    review.innerHTML = `<p class="hint">独立记录 · 来自留存的登记或反馈快照</p>${registrationHtml(record, registration, {standalone:true})}
      ${saved ? `<p>已保存反馈 · ${esc(OUTCOMES[saved.outcome] || '')}${saved.observedOn ? ' · ' + esc(saved.observedOn) : ''}</p><p class="journal-prose">${esc(saved.note)}</p>` : ''}`;
  } else {
    review.innerHTML = feedbackHtml(record, feedback) || '<p class="hint">保存解读后，可以在这里记录实际结果。</p>';
  }
  for (const block of review.querySelectorAll('details')) block.open = true;
  const inputs = [...review.querySelectorAll('input, select, textarea')];
  const draft = drafts.get(String(record.id));
  if (draft?.length === inputs.length) inputs.forEach((input, i) => {
    input.value = draft[i][0];
    if (input.type === 'checkbox') input.checked = draft[i][1];
  });
  const reviewState = statuses[record.reviewState];
  el('journalTabReview').querySelector('.journal-review-dot').hidden = !['pending', 'overdue'].includes(record.reviewState);
  el('journalTabReview').setAttribute('aria-label', reviewState ? `复盘，${reviewState}` : '复盘');
  more.querySelector('[data-action=delete]').hidden = Boolean(record.standalone);
  el('journalTitle').textContent = guaNames(record)[0] || (Number.isFinite(record.ts) ? formatTime(record.ts) : '记录详情');
}

function ensurePlate() {
  if (plate.firstElementChild) return;
  const cast = castFor(selected);
  plate.innerHTML = `${cast?.lines?.length ? '<div class="journal-plate-tools"><button type="button" id="journalExpandPlate" class="journal-tool" aria-pressed="false">放大盘面</button></div>' : ''}${historyCastHtml(cast, selected.ts)}`;
  const root = plate.querySelector('.history-cast');
  if (root && selected.cast) {
    let canonical;
    try { canonical = normalizeLegacyCast(selected.cast); } catch { return; }
    mountPlateRules(canonical, {
      root, summary:root.querySelector('.journal-plate-overview'), lines:root.querySelector('.history-cast-lines'),
    });
  }
}

function listButton(id) {
  return [...historyList.querySelectorAll('.history-item')].find(row => row.dataset.id === id)?.firstElementChild;
}

function restoreListPosition() {
  if (!listPosition) {
    scroll.scrollTop = 0;
    return;
  }
  const row = listButton(listPosition.anchor)?.parentElement;
  scroll.scrollTop = row ? scroll.scrollTop + row.getBoundingClientRect().top -
    scroll.getBoundingClientRect().top - listPosition.offset : listPosition.top;
}

function rememberList() {
  const top = scroll.getBoundingClientRect().top;
  const anchor = [...historyList.children].find(row => row.matches('.history-item') && row.getBoundingClientRect().bottom > top);
  listPosition = { anchor: anchor?.dataset.id, offset: (anchor?.getBoundingClientRect().top ?? top) - top, top: scroll.scrollTop };
}

function setView(next) {
  if (view === 'backup' && next !== view) dialog.dispatchEvent(new Event('journal:leave-backup'));
  dismissJournalLayer(false);
  view = next;
  dialog.dataset.journalView = next;
  el('journalListView').hidden = view !== 'list';
  el('journalBackupView').hidden = view !== 'backup';
  el('journalBackupBtn').hidden = view !== 'list';
  el('closeJournalBtn').hidden = view === 'detail';
  el('journalBackBtn').hidden = view === 'list';
  detail.hidden = tabs.hidden = moreButton.hidden = view !== 'detail';
  if (view !== 'detail') {
    dialog.removeAttribute('data-journal-wide');
    el('journalTitle').textContent = view === 'list' ? '我的卦簿' : '备份与恢复';
  }
}

function activateTab(next, focus = true) {
  if (next === 'plate') ensurePlate();
  dismissJournalLayer(false);
  tabScroll[tab] = scroll.scrollTop;
  tab = next;
  for (const [i, button] of tabButtons.entries()) {
    const active = button.dataset.journalTab === tab;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
    panels[i].hidden = !active;
  }
  scroll.scrollTop = tabScroll[tab] ?? 0;
  if (focus) tabs.querySelector('[aria-selected=true]').focus({preventScroll:true});
}

export function openJournalRecord(id, section = 'reading') {
  selected = records.find(record => String(record.id) === id);
  if (!selected) return false;
  if (selected.type === 'plate' && section === 'reading') section = 'plate';
  if (view === 'list') rememberList();
  setView('detail');
  renderDetail(loadRegistrations(), loadFeedback());
  scroll.scrollTop = 0;
  tab = 'reading';
  tabScroll = {};
  activateTab(section);
  return true;
}

export function returnToJournalList(id = detail.dataset.id) {
  captureDraft();
  selected = null;
  detail.removeAttribute('data-id');
  setView('list');
  restoreListPosition();
  (listButton(id) || listButton(listPosition?.anchor) || el('journalBackupBtn')).focus({preventScroll:true});
}

export function resetJournalView() {
  captureDraft();
  selected = null;
  detail.removeAttribute('data-id');
  setView('list');
  listPosition = null;
  scroll.scrollTop = 0;
}

export function dismissJournalLayer(restoreFocus = true) {
  if (!more.hidden) {
    more.hidden = true;
    moreButton.setAttribute('aria-expanded', 'false');
    if (restoreFocus) moreButton.focus({preventScroll:true});
    return true;
  }
  if (!peek.hidden) {
    peek.hidden = true;
    peekButton?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) peekButton?.focus({preventScroll:true});
    peekButton = null;
    return true;
  }
  const rule = plate.querySelector('.plate-rule-tag[aria-expanded=true]');
  if (rule) {
    plate.querySelector('.plate-rule-close')?.click();
    return true;
  }
  return false;
}

function showLinePeek(button, keyboard) {
  const wasOpen = peekButton === button;
  dismissJournalLayer(false);
  if (wasOpen) return;
  const line = castFor(selected)?.lines?.[Number(button.dataset.line) - 1];
  if (!line) return;
  peekButton = button;
  button.setAttribute('aria-expanded', 'true');
  el('journalLineTitle').textContent = line.爻位 || `第 ${button.dataset.line} 爻`;
  const changed = line.是否动爻 && line.变纳甲 ? `变出 ${line.变纳甲}${line.变五行 || ''} ${line.变六亲 || ''}` : '';
  el('journalLineFacts').textContent = [
    line.六亲, [line.纳甲, line.五行].filter(Boolean).join(''), line.六神, line.状态,
    line.是否世爻 ? '世爻' : '', line.是否应爻 ? '应爻' : '',
    changed.trim(), line.月令 ? '月令 ' + line.月令 : '', line.日辰关系,
  ].filter(Boolean).join(' · ');
  peek.hidden = false;
  const sheet = dialog.getBoundingClientRect();
  const anchor = button.getBoundingClientRect();
  const viewport = window.visualViewport;
  const floor = Math.min(sheet.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight);
  const header = tabs.getBoundingClientRect().bottom;
  const below = anchor.bottom + 8 + peek.offsetHeight <= floor - 8;
  const y = below ? anchor.bottom + 8 : anchor.top - peek.offsetHeight - 8;
  peek.style.top = `${Math.max(header, Math.min(y, floor - peek.offsetHeight - 8)) - sheet.top}px`;
  if (keyboard) el('journalSeePlate').focus({preventScroll:true});
}

function showLineOnPlate() {
  const line = Number(peekButton?.dataset.line);
  activateTab('plate');
  for (const node of plate.querySelectorAll('.is-linked-highlight')) node.classList.remove('is-linked-highlight');
  for (const col of plate.querySelectorAll('.gua-diagram-col')) col.querySelectorAll('.gd-line')[6 - line]?.classList.add('is-linked-highlight');
  const row = plate.querySelector(`[data-history-line="${line}"]`);
  row?.classList.add('is-linked-highlight');
  row?.focus({preventScroll:true});
  row?.scrollIntoView({block:'nearest'});
}

function setFilter(next) {
  filter = next;
  renderHistory();
  scroll.scrollTop = 0;
}

export function initializeJournalViews() {
  search.addEventListener('input', () => {
    renderHistory();
    scroll.scrollTop = 0;
  });
  resetFilters.addEventListener('click', () => {
    search.value = '';
    setFilter('all');
    search.focus({preventScroll:true});
  });
  filters.addEventListener('click', event => {
    const button = event.target.closest('[data-journal-filter]');
    if (button) setFilter(button.dataset.journalFilter);
  });
  el('gotoOverdueRegistrationsBtn').addEventListener('click', () => {
    setFilter('overdue');
    filters.querySelector('[data-journal-filter=overdue]').focus({preventScroll:true});
  });
  historyList.addEventListener('click', event => {
    const item = event.target.closest('.history-item');
    if (item) openJournalRecord(item.dataset.id);
  });
  el('journalBackupBtn').addEventListener('click', () => {
    rememberList();
    setView('backup');
    scroll.scrollTop = 0;
    el('journalBackBtn').focus({preventScroll:true});
  });
  el('journalBackBtn').addEventListener('click', () => returnToJournalList());
  tabs.addEventListener('click', event => {
    const button = event.target.closest('[data-journal-tab]');
    if (button) activateTab(button.dataset.journalTab);
  });
  tabs.addEventListener('keydown', event => {
    const i = tabButtons.indexOf(event.target);
    const next = { ArrowLeft:(i+2)%3, ArrowRight:(i+1)%3, Home:0, End:2 }[event.key];
    if (i < 0 || next === undefined) return;
    event.preventDefault();
    activateTab(tabButtons[next].dataset.journalTab);
  });
  moreButton.addEventListener('click', () => {
    if (!more.hidden) {
      dismissJournalLayer();
      return;
    }
    dismissJournalLayer(false);
    more.hidden = false;
    moreButton.setAttribute('aria-expanded', 'true');
    el('copyJournalReadingBtn').focus({preventScroll:true});
  });
  el('copyJournalReadingBtn').addEventListener('click', async () => {
    const turns = historyTurnsOf(selected).map(({role, text}) => `${role === 'user' ? '问' : '答'}：${text || ''}`);
    try {
      await copyTextToClipboard(turns.join('\n\n'), dialog);
      showToast('已复制全文');
    } catch {
      showToast('未能复制，请选中正文手动复制。', 'error');
    }
    if (!more.hidden) dismissJournalLayer();
  });
  reading.addEventListener('click', event => {
    const button = event.target.closest('.history-line-mention');
    if (button) showLinePeek(button, event.detail === 0);
  });
  plate.addEventListener('click', event => {
    const button = event.target.closest('#journalExpandPlate');
    if (!button) return;
    const wide = dialog.toggleAttribute('data-journal-wide');
    button.setAttribute('aria-pressed', String(wide));
    button.textContent = wide ? '恢复大小' : '放大盘面';
  });
  el('journalSeePlate').addEventListener('click', showLineOnPlate);
  el('journalLineClose').addEventListener('click', () => dismissJournalLayer());
  scroll.addEventListener('scroll', () => {
    if (!peek.hidden) dismissJournalLayer(peek.contains(document.activeElement));
  }, {passive:true});
  window.visualViewport?.addEventListener('resize', () => {
    if (!peek.hidden) dismissJournalLayer(peek.contains(document.activeElement));
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog && (!peek.hidden || !more.hidden)) {
      dismissJournalLayer();
      event.stopImmediatePropagation();
    }
  }, true);
  dialog.addEventListener('pointerdown', event => {
    if (event.target === dialog) return;
    if (!peek.hidden && !peek.contains(event.target) && !event.target.closest('.history-line-mention')) {
      dismissJournalLayer(peek.contains(document.activeElement));
    }
    if (!more.hidden && !more.contains(event.target) && !event.target.closest('#journalMoreBtn, #confirmOverlay')) {
      dismissJournalLayer(false);
    }
  });
}

function renderHistory() {
  const history = loadHistory();
  const feedback = loadFeedback();
  const registration = loadRegistrations();
  const reviewIndex = new Map();
  const now = new Date();
  for (const key of ['pending', 'overdue', 'reviewed']) {
    for (const entry of registrationReviewList(registration.entries, key, now).entries) reviewIndex.set(entry.historyId, key);
  }
  const feedbackIndex = new Map(feedback.entries.map(entry => [entry.historyId, entry.outcome]));
  records = registeredRows(history, registration, feedback).map(record => {
    const outcome = feedbackIndex.get(String(record.id));
    const result = outcome && !['pending', 'unclear'].includes(outcome);
    const reviewState = reviewIndex.get(String(record.id)) || (outcome ? result ? 'reviewed' : 'pending' : '');
    return {...record, reviewState};
  });
  if (!records.length) {
    search.value = '';
    filter = 'all';
  }
  const query = search.value.trim().toLocaleLowerCase();
  const rows = records.filter(record => {
    if (filter !== 'all' && record.reviewState !== filter && !(filter === 'pending' && record.reviewState === 'overdue')) return false;
    const cast = record.cast;
    const outcome = OUTCOMES[feedbackIndex.get(String(record.id))] || '';
    return !query || [historyTurnsOf(record)[0]?.text, ...guaNames(record), cast?.palaceText,
      cast?.canonical?.display?.palace_text, outcome].join(' ').toLocaleLowerCase().includes(query);
  });
  const focused = document.activeElement?.closest('.history-item')?.dataset.id;
  search.closest('.history-search').hidden = filters.hidden = !records.length;
  historyCount.textContent = history.length;
  el('aiHistorySearchCount').textContent = `显示 ${rows.length} 条，共 ${records.length} 条`;
  for (const button of filters.children) button.setAttribute('aria-pressed', String(button.dataset.journalFilter === filter));
  historyEmpty.hidden = Boolean(rows.length);
  resetFilters.hidden = !records.length || Boolean(rows.length);
  historyEmpty.innerHTML = records.length && !rows.length ? '<p>没有符合条件的记录。</p>' : emptyMarkup;
  historyList.hidden = !rows.length;
  let lastGroup;
  historyList.innerHTML = rows.map(record => {
    const turns = historyTurnsOf(record);
    const firstAnswer = turns.find(turn => turn.role === 'assistant');
    const { directionLabel } = extractDirectionAndProse(firstAnswer?.text);
    const group = historyGroupLabel(record.ts, now);
    const heading = group !== lastGroup ? `<h4 class="history-group-title">${group}</h4>` : '';
    lastGroup = group;
    const followups = turns.slice(1).filter(turn => turn.role === 'user').length;
    const state = statuses[record.reviewState] || (record.standalone ? '留存' : followups ? `${followups} 次追问` : record.type === 'prompt' ? '提示词' : record.type === 'plate' ? '原卦' : '');
    const stamp = new Date(record.ts);
    const date = record.ts && Number.isFinite(stamp.getTime()) ? `${stamp.getMonth()+1}/${stamp.getDate()}` : '';
    return `${heading}<div class="history-item" data-id="${esc(String(record.id))}">
      <button type="button" class="history-item-head">
        <span class="history-item-q">${esc(turns[0]?.text || record.question || '未填写问题')}</span>
        <span class="history-item-meta"><span class="journal-entry-gua">${esc(guaNames(record).join(' → '))}</span>
        ${directionLabel ? `<span class="journal-direction">${esc(directionLabel)}</span>` : ''}
        ${date ? `<time>${date}</time>` : ''}
        ${state ? `<span class="journal-entry-state${record.reviewState === 'overdue' ? ' is-overdue' : ''}">${record.standalone ? '独立 · ' : ''}${state}</span>` : ''}</span>
      </button></div>`;
  }).join('');
  if (focused && view === 'list') (listButton(focused) || el('journalBackupBtn')).focus({preventScroll:true});
  const overdue = [...reviewIndex.values()].filter(state => state === 'overdue').length;
  el('registrationDueBanner').hidden = overdue === 0 || filter === 'overdue';
  el('registrationDueText').textContent = `${overdue} 条判断已逾期，待记录实际结果`;
  el('openJournalBtn').toggleAttribute('data-has-overdue', overdue > 0);
  const management = el('clearHistoryBtn').closest('.journal-management');
  if (!history.length && management.contains(document.activeElement)) el('journalBackBtn').focus({preventScroll:true});
  management.hidden = aiStats.closest('.history-stats').hidden = !history.length;
  el('exportFeedbackBtn').hidden = !records.length;
  renderStats(history);
  if (el('registrationLibrary').open) renderRegistrationLibrary();

  if (view === 'detail' && selected) {
    const current = records.find(record => String(record.id) === String(selected.id));
    if (!current) {
      returnToJournalList();
      return;
    }
    captureDraft();
    const active = document.activeElement;
    const field = active?.matches('input, select, textarea') ? active : null;
    const fieldIndex = [...review.querySelectorAll('input, select, textarea')].indexOf(field);
    dismissJournalLayer(false);
    selected = current;
    const position = scroll.scrollTop;
    const highlighted = plate.querySelector('[data-history-line].is-linked-highlight')?.dataset.historyLine;
    const savedPlate = plate.firstElementChild && JSON.stringify(detail.castSnapshot) === JSON.stringify(current.cast);
    const nodes = savedPlate ? [...plate.childNodes] : null;
    renderDetail(registration, feedback);
    if (nodes) plate.append(...nodes);
    if (tab === 'plate') ensurePlate();
    if (highlighted && !nodes) plate.querySelector(`[data-history-line="${highlighted}"]`)?.classList.add('is-linked-highlight');
    scroll.scrollTop = position;
    const nextField = review.querySelectorAll('input, select, textarea')[fieldIndex];
    if (nextField) nextField.focus({preventScroll:true});
    else if (detail.contains(active) === false && active?.isConnected === false) tabs.querySelector('[aria-selected=true]').focus({preventScroll:true});
  }
}

export { renderStats, renderHistory };
