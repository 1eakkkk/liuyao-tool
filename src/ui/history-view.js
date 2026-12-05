import { setAccordion } from './disclosure.js';
import { openOverdueRegistrations, overdueRegistrationCount, renderRegistrationLibrary } from './judgment-registration.js';
import { normalizeLegacyCast, toLegacyCast } from '../core/normalize.js';
import {upgradeOverviewText} from '../core/overview.js';
import { buildGuaDiagramHtml, structLineToDiagram } from './plate-markup.js';
import { spiritDotHtml, boldDateHtml, boldPillarsHtml, formatTime, escapeHtml } from './helpers.js';
import { aiStats, historyList, historyEmpty, historyCount } from './dom.js';
import { pillarsAndKongText } from '../ai/formatter.js';
import { tokenizeLineMentions } from '../ai/unified.js';
import { loadHistory, loadLifetimeStats, historyTurnsOf } from '../storage/history.js';
import { buildDateDisplayText } from '../core/ganzhi.js';
import { feedbackHtml } from './outcome-feedback.js';
import { loadFeedback, OUTCOMES } from '../storage/outcome-feedback.js';
import {isUnavailableHistoryReply} from './history-scope.js';
import { mountPlateRules } from './plate-rule-view.js';

let historySearchInput = null;
let historySearchCount = null;
function ensureHistorySearchListener(){
  historySearchInput = document.getElementById('aiHistorySearch');
  historySearchCount = document.getElementById('aiHistorySearchCount');
  if(historySearchInput && historySearchInput.dataset.historySearchBound !== 'true'){
    historySearchInput.dataset.historySearchBound = 'true';
    historySearchInput.addEventListener('input', renderHistory);
  }
  if(historyList && historyList.dataset.historyLineBound !== 'true'){
    historyList.dataset.historyLineBound = 'true';
    historyList.addEventListener('click', event => {
      const button = event.target.closest('button[data-action="history-line"]');
      if(!button) return;
      const item = button.closest('.history-item');
      const line = Number(button.dataset.line);
      const plate = item?.querySelector('details.history-plate');
      if(!plate || !Number.isInteger(line) || line < 1 || line > 6) return;
      if(!plate.open) plate.open = true;
      for(const node of plate.querySelectorAll('.is-linked-highlight')) node.classList.remove('is-linked-highlight');
      const row = plate.querySelector(`.history-line-row[data-history-line="${line}"]`);
      if(row) row.classList.add('is-linked-highlight');
      for(const col of plate.querySelectorAll('.gua-diagram-col')) {
        const diagramLine = [...col.querySelectorAll('.gd-line')][6 - line];
        if(diagramLine) diagramLine.classList.add('is-linked-highlight');
      }
      row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }
  const overdueBtn = document.getElementById('gotoOverdueRegistrationsBtn');
  if(overdueBtn && overdueBtn.dataset.overdueBound !== 'true'){
    overdueBtn.dataset.overdueBound = 'true';
    overdueBtn.addEventListener('click', openOverdueRegistrations);
  }
}

function formatHistoryProseHtml(text, hasPlate) {
  if(!hasPlate) return escapeHtml(text);
  return tokenizeLineMentions(text).tokens.map(token => token.type === 'line'
    ? `<button type="button" class="history-line-mention" data-action="history-line" data-line="${token.line}">${escapeHtml(token.value)}</button>`
    : escapeHtml(token.value)).join('');
}



// ---- 把排盘快照渲染成历史记录展开后排在最上面的一小块摘要，格式贴近网上解卦博主发帖时
// 惯常展示的样子：先是本卦/变卦/宫位/上下卦/日柱空亡，再是逐爻的六亲六神纳甲五行状态、
// 世应空亡动标记——有什么字段就显示什么，不硬凑。老记录（改版之前存的）没有cast这个字段，
// 这里直接返回空字符串，那条记录展开后就只看到问答，不强行补数据、不做迁移。
// ts：这条历史记录的起卦时间戳（r.ts），给老记录（还没存dateText那一批）兜底现算日期用——
// 新记录直接用存好的cast.dateText（跟当时年月时柱算的是同一个Date，更准），两者不会同时用。
function historyCastHtml(cast, ts){
  if(!cast) return '';
  if(cast.canonical || cast.schema_version){
    try { cast = toLegacyCast(cast); } catch { /* Keep the readable legacy fields of unsupported records. */ }
  }
  const nameRow = `本卦：<b>${escapeHtml(cast.guaName||'')}</b>`
    + (cast.bianGuaName ? `　→　变卦：<b>${escapeHtml(cast.bianGuaName)}</b>` : '')
    + (cast.source === 'manual' ? '　（线下摇卦录入）' : cast.source === 'physics' ? '　（物理模拟投掷）' : '');
  const dateText = cast.dateText || (ts ? buildDateDisplayText(new Date(ts)) : '');
  const dateHtml = dateText ? boldDateHtml(escapeHtml(dateText)) : '';
  // 年月日时+空亡：新记录有fourPillarsText/kongText，走pillarsAndKongText统一拼接；
  // 老记录（改版前存的，只有dayKongText）自动退回旧文案，boldPillarsHtml两种格式都能加粗。
  const pillarsKongHtml = boldPillarsHtml(escapeHtml(pillarsAndKongText(cast) || ('日柱：'+(cast.ganzhi||''))));
  // 逐爻明细改成一爻一行的小网格（爻位/六亲六神/纳甲五行状态+标记三列对齐），
  // 比之前挤在一整行里用全角空格隔开、窄屏上换行错位要工整得多。
  const rawLines = (cast.lines||[]).slice().reverse();
  const linesRows = rawLines.map((ln, idx) => {
    let tag = '';
    if(ln.是否世爻) tag += '世';
    if(ln.是否应爻) tag += '应';
    if(ln.是否动爻) tag += '动';
    if(ln.是否空亡) tag += '空';
    const tagHtml = tag ? `<span class="history-line-tag">${escapeHtml(tag)}</span>` : '';
    const lineAttr = rawLines.length === 6 ? ` data-history-line="${6 - idx}"` : '';
    return `<div class="history-line-row"${lineAttr}>
      <span class="history-line-pos">${escapeHtml(ln.爻位||'')}</span>
      <span>${escapeHtml(ln.六亲||'')}·${spiritDotHtml(ln.六神)}${escapeHtml(ln.六神||'')}</span>
      <span>${escapeHtml(ln.纳甲||'')}${escapeHtml(ln.五行||'')}·${escapeHtml(ln.状态||'')}${tagHtml}</span>
    </div>`;
  }).join('');
  // 卦象爻画图：跟起卦当下的排盘区（renderPlate/renderPlateFromCastData）用同一份画法，
  // 只是外层套了 .history-cast 这个类名，CSS 里已经有对应的缩小版样式（见前面 .history-cast .gua-diagram 一节）。
  const diagramHtml = (Array.isArray(cast.lines) && cast.lines.length === 6)
    ? buildGuaDiagramHtml(cast.lines.map(structLineToDiagram), cast.guaName, cast.bianGuaName)
    : '';
  return `<div class="history-cast">
    <div class="history-cast-head">${nameRow}</div>
    ${diagramHtml}
    <div class="history-cast-head">${escapeHtml(cast.palaceText||'')}　${escapeHtml(cast.lowerUpperText||'')}</div>
    ${dateHtml ? `<div class="history-cast-head">${dateHtml}</div>` : ''}
    <div class="history-cast-head">${pillarsKongHtml}</div>
    <div class="history-cast-lines">${linesRows}</div>
    ${cast.overallTrendText ? `<div class="history-cast-head">证据速览：${escapeHtml(upgradeOverviewText(cast.overallTrendText))}</div>` : ''}
  </div>`;
}


function renderStats(){
  const list = loadHistory();
  if(!list.length){ aiStats.textContent = ''; return; }
  // tokens/费用改从终身计数器读（不受历史记录 HISTORY_MAX 裁剪影响，见 loadLifetimeStats 上方注释），
  // 卦数/问答轮数依然从当前历史列表现算——这两项本来就是"当前还留着的记录"的计数，
  // 语义上跟着列表走是对的，只有涉及真金白银的tokens/费用才必须是不会被裁没的终身总额。
  const lifetime = loadLifetimeStats();
  const totalRounds = list.reduce((s,r)=> s + historyTurnsOf(r).filter(t=>t.role==='assistant').length, 0);
  // "输出提示词"那条路径现在也会写历史，但它没调AI、不产生token/费用，混进"累计解读"的
  // 卦数里容易让人误以为都是AI解读；这里把"提示词导出"单独报个数，list.length依然是总条数。
  const promptCount = list.filter(r => r.type === 'prompt').length;
  const breakdown = promptCount ? `（AI解读${list.length-promptCount} · 提示词导出${promptCount}）` : '';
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

function mountHistoryRulesOnOpen(details, snapshot) {
  function onOpen() {
    if (!details.open) return;
    details.removeEventListener('toggle', onOpen);
    let cast;
    try { cast = normalizeLegacyCast(snapshot); } catch { return; }
    const root = details.querySelector('.history-cast');
    mountPlateRules(cast, {
      root,
      summary: root.querySelector('.gua-diagram') ?? root.firstElementChild,
      lines: root.querySelector('.history-cast-lines'),
    });
  }
  details.addEventListener('toggle', onOpen);
  onOpen();
}

// 每条历史记录是一整次摇卦对应的会话（首次解读+若干次追问都在同一条里），不是每次AI调用一条平铺记录。
// 旧版本存的是扁平记录（question/text字段，没有turns），historyTurnsOf已经做了兼容读取，这里不用管新旧格式。
function renderHistory(){
  ensureHistorySearchListener();
  const views = new Map([...historyList.querySelectorAll('.history-item')].map(item => [item.dataset.id, {
    expanded: item.classList.contains('expanded'),
    open: [...item.querySelectorAll('details[open]')].map(d => d.dataset.view),
    scroll: item.querySelector('.history-item-body')?.scrollTop || 0,
    feedbackDraft: [...item.querySelectorAll('[data-feedback]')].filter(n => 'value' in n).map(n => [n.dataset.feedback, n.value]),
    registrationDraft: [...item.querySelectorAll('[data-registration]')].filter(n => 'value' in n).map(n => [n.dataset.registration,n.value,n.checked]),
  }]));
  const active = historyList.contains(document.activeElement) ? document.activeElement : null;
  const focusId = active?.closest('.history-item')?.dataset.id;
  const focusView = active?.closest('details')?.dataset.view;
  const focusAction = active?.dataset.action;
  const allRecords = loadHistory().slice().sort((a, b) => b.ts - a.ts); // 最新的在最上面
  const hasHistory = allRecords.length > 0;
  const search = historySearchInput?.closest('.history-search');
  const toolbar = historyCount.closest('.history-toolbar');
  const stats = aiStats.closest('.history-stats');
  const management = document.querySelector('.journal-management');
  const shouldRefocus = !hasHistory && [search, stats, management, historyList].some(section => section?.contains(document.activeElement));
  for (const section of [search, toolbar, stats, management]) if (section) section.hidden = !hasHistory;
  if (!hasHistory && stats) stats.open = false;
  if (!hasHistory && historySearchInput) historySearchInput.value = '';
  const query = historySearchInput?.value.trim().toLocaleLowerCase() || '';
  const feedback = loadFeedback();
  const feedbackByHistoryId = new Map(feedback.entries.map(entry => [String(entry.historyId), OUTCOMES[entry.outcome] || '']));
  const list = query ? allRecords.filter(r => {
    const q = String(historyTurnsOf(r)[0]?.text || r.question || '');
    const c = r.cast;
    const guaNames = c?.canonical ? `${c.canonical.hexagram?.primary?.name || ''} ${c.canonical.hexagram?.changed?.name || ''} ${c.canonical.display?.palace_text || ''}`
      : `${c?.guaName || ''} ${c?.bianGuaName || ''} ${c?.palaceText || ''}`;
    const fbLabel = feedbackByHistoryId.get(String(r.id)) || '';
    return `${q} ${guaNames} ${fbLabel}`.toLocaleLowerCase().includes(query);
  }) : allRecords;
  historyCount.textContent = allRecords.length;
  if(historySearchCount) historySearchCount.textContent = query ? `${list.length} / ${allRecords.length} 条` : `${allRecords.length} 条`;
  if(historyEmpty.dataset.defaultHtml === undefined) historyEmpty.dataset.defaultHtml = historyEmpty.innerHTML;
  historyEmpty.hidden = Boolean(list.length);
  historyList.hidden = !list.length;
  historyEmpty.innerHTML = list.length || !query ? historyEmpty.dataset.defaultHtml : '没有找到匹配的问题。';
  let lastGroup = '';
  historyList.innerHTML = list.map((r, index) => {
    const turns = historyTurnsOf(r);
    const roundCount = turns.filter(t=>t.role==='assistant').length;
    // historyTurnsOf()两条分支里turns[0]永远是这一条记录最初的那个"问"（不管是prompt类型
    // 只有一轮，还是AI解读类型有问有答），这里单独摘出来放在展开正文最上面，
    // 问答优先，完整卦盘放在独立的按需展开入口。
    const firstQuestion = turns[0]?.text || r.question || '';
    const answerExcerpt = turns.find(t => t.role === 'assistant')?.text || '';
    const plainExcerpt = [...String(answerExcerpt).replace(/<[^>]*>/g, ' ').replace(/[*#`]/g, '').replace(/\s+/g, ' ').trim()].slice(0, 120).join('');
    let followUpNumber = 0;
    let assistantCount = 0;
    const castHtml = historyCastHtml(r.cast, r.ts);
    const hasPlate = !!castHtml;
    const restTurnsHtml = turns.slice(1).map((t, turnIndex) => {
      const text = String(t.text || '');
      if (t.role === 'user') followUpNumber++;
      const label = t.role === 'user' ? `第 ${followUpNumber} 次追问` : (++assistantCount === 1 ? '首次解读' : '回复');
      const labelHtml = `<span class="history-turn-label">${label}</span>`;
      if(isUnavailableHistoryReply(r,t))return `<div class="history-turn"><b>旧版解读记录：</b>当时使用的取法限制已取消。以下保留原回复；不会自动重新生成或收费。</div><details class="history-long-turn" data-view="turn-${turnIndex}"><summary>${labelHtml}　查看此前收到的 AI 回复</summary><div class="history-turn history-turn-assistant">${labelHtml}${escapeHtml(text)}</div></details>`;
      // Split only our own archived metadata marker; never reinterpret AI prose as HTML.
      const evidenceMarker = '\n\n以下为 AI 判断；格式与引用检查不代表预测正确。规则和其来源事实不重复计为依据。';
      const evidenceStart = r.readingMode === 'structured' && t.role === 'assistant' ? text.indexOf(evidenceMarker) : -1;
      if (evidenceStart >= 0) return `<div class="history-turn history-turn-assistant reading-prose">${labelHtml}${formatHistoryProseHtml(text.slice(0, evidenceStart), hasPlate)}</div><details class="history-reading-evidence" data-view="turn-${turnIndex}-evidence"><summary>查看依据与补充说明</summary><div class="reading-prose">${escapeHtml(text.slice(evidenceStart).trim())}</div></details>`;
      const renderedBody = t.role === 'assistant' ? formatHistoryProseHtml(text, hasPlate) : escapeHtml(text);
      if (text.length <= 300) return `<div class="history-turn history-turn-${t.role}${t.role === 'assistant' ? ' reading-prose' : ''}">${labelHtml}${renderedBody}</div>`;
      const preview = text.replace(/\s+/g, ' ').slice(0, 100);
      return `<details class="history-long-turn" data-view="turn-${turnIndex}"><summary>${labelHtml}<span class="history-turn-preview">${escapeHtml(preview)}…</span><span class="history-expand-label">展开全文</span><span class="history-collapse-label">收起全文</span></summary><div class="history-turn history-turn-${t.role}${t.role === 'assistant' ? ' reading-prose' : ''}">${labelHtml}${renderedBody}</div></details>`;
    }).join('');
    const isPrompt = r.type === 'prompt';
    const tagHtml = isPrompt
      ? `<span class="history-item-tag">提示词导出</span>`
      : `<span class="history-item-tag">首次解读${Math.max(0, roundCount - 1) ? ` · ${roundCount - 1}次追问` : ''}</span>`;
    // roleLabel/styleLabel 是后加的字段，早于这次改动生成的老记录里没有，
    // 这里做兼容：没有就不拼这一截，不显示"undefined · undefined"这种东西。
    const configLabel = r.roleLabel ? escapeHtml(`${r.roleLabel}${r.styleLabel ? '·' + r.styleLabel : ''}`) : '';
    const compatibleMeta = `${r.totalTokens == null ? '未返回用量' : `token共${r.totalTokens}`} · 当前为自定义接口，费用以服务商账单为准`;
    const baseMetaText = isPrompt
      ? '未直接调用AI，仅生成提示词'
      : r.externalOnly ? (r.readingMode === 'structured' ? '外部 AI 回复，本站未产生 API 费用' : '外部 AI 回复 · 未核对') : r.provider === 'compatible' ? compatibleMeta : `token共${r.totalTokens||0} · 约¥${(r.costYuan||0).toFixed(4)}`;
    const metaText = configLabel ? `${baseMetaText} · ${configLabel}` : baseMetaText;
    const questionHtml = `<div class="history-turn history-turn-user history-q-top"><b>问：</b>${escapeHtml(firstQuestion)}</div>`;
    // roleCustomText/styleCustomText 是这次改动新加的字段，只有"当时选的正是自定义档"才会
    // 有内容——存的是那一刻"设置"里自定义人设/风格文本框的原文快照。之前只存了"自定义人设"
    // 这四个字的标签，用户后来改动或清空设置面板里的自定义文字后，旧记录就再也看不出当时
    // 具体写的是什么、没法准确复现那次到底按什么规则断的；现在把原文一并存进快照。
    // 老记录（这次改动之前生成的）没有这两个字段，下面兼容处理成空字符串，不额外显示。
    const customConfigParts = [];
    if(r.roleCustomText) customConfigParts.push(`<div class="history-turn history-custom-config"><b>当时的自定义人设：</b>${escapeHtml(r.roleCustomText)}</div>`);
    if(r.styleCustomText) customConfigParts.push(`<div class="history-turn history-custom-config"><b>当时的自定义风格：</b>${escapeHtml(r.styleCustomText)}</div>`);
    const customConfigHtml = customConfigParts.join('');
    const plateHtml = castHtml ? `<details class="history-plate" data-view="plate"><summary>查看当时卦盘</summary>${castHtml}</details>` : '';
    const group = historyGroupLabel(r.ts);
    const groupHeading = group !== lastGroup ? `<h4 class="history-group-title">${group}</h4>` : '';
    lastGroup = group;
    return `${groupHeading}
    <div class="history-item journal-entry" data-id="${escapeHtml(String(r.id))}">
      <button type="button" class="history-item-head" data-action="toggle" aria-expanded="false" aria-controls="history-body-${index}">
        <span class="history-item-q">${escapeHtml(firstQuestion)}</span>
        ${r.readingMode === 'structured' ? '<span class="history-item-tag">结构化</span>' : ''}${tagHtml}
        <span class="history-item-time">${formatTime(r.ts)}</span>
      </button>
      <div class="history-item-meta">${metaText}</div>
      ${plainExcerpt ? `<div class="history-preview">${escapeHtml(plainExcerpt)}${plainExcerpt.length >= 120 ? '…' : ''}</div>` : ''}
      <div class="history-fold accordion-expand" inert><div class="accordion-inner"><div id="history-body-${index}" class="history-item-body" tabindex="0" role="region" aria-label="历史记录详情，可滚动">${questionHtml}${restTurnsHtml}${customConfigHtml}${feedbackHtml(r, feedback)}${plateHtml}</div></div></div>
      <button type="button" class="history-item-del ghost-action ghost-danger" data-action="delete">删除这条</button>
    </div>
  `;
  }).join('');
  for (const [index, item] of [...historyList.querySelectorAll('.history-item')].entries()) {
    const view = views.get(item.dataset.id);
    if (view) {
      item.classList.toggle('expanded', view.expanded);
      setAccordion(item.querySelector('.history-fold'), view.expanded, true);
      item.querySelector('.history-item-head').setAttribute('aria-expanded', String(view.expanded));
      for (const details of item.querySelectorAll('details')) details.open = view.open.includes(details.dataset.view);
      item.querySelector('.history-item-body').scrollTop = view.scroll;
      for (const [field, value] of view.feedbackDraft) {
        const input = item.querySelector(`[data-feedback="${field}"]`);
        if (input) input.value = value;
      }
      for (const [field,value,checked] of view.registrationDraft) {
        const input=item.querySelector(`[data-registration="${field}"]`);
        if(input){input.value=value;if(input.type==='checkbox')input.checked=checked;}
      }
    }
    if (item.dataset.id === focusId) {
      const target = focusView ? [...item.querySelectorAll('details')].find(d => d.dataset.view === focusView)?.querySelector('summary')
        : focusAction ? [...item.querySelectorAll('[data-action]')].find(n => n.dataset.action === focusAction) : item.querySelector('.history-item-body');
      target?.focus({preventScroll: true});
    }
    const plate = item.querySelector('.history-plate');
    if (plate) mountHistoryRulesOnOpen(plate, list[index].cast);
  }
  renderStats();
  renderRegistrationLibrary();
  const overdue = overdueRegistrationCount();
  const dueBanner = document.getElementById('registrationDueBanner');
  const dueText = document.getElementById('registrationDueText');
  if (dueBanner && dueText) {
    dueBanner.hidden = overdue === 0;
    dueText.textContent = overdue ? `有 ${overdue} 条判断登记已过截止日期，待记录实际结果` : '';
  }
  document.getElementById('openJournalBtn')?.toggleAttribute('data-has-overdue', overdue > 0);
  if (shouldRefocus) document.querySelector('#journalBackup > summary')?.focus({preventScroll: true});
}

export { historyCastHtml, renderStats, renderHistory };
