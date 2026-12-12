import { showWorkbenchReading } from './workbench.js';
import { activeProvider, COMPATIBLE_BILLING, providerDisplayName, providerIdentity } from '../ai/provider.js';
import { interpretUnifiedWithProvider, followUpUnifiedWithProvider } from '../ai/conversation-provider.js';
import { adoptExternalUnifiedTurn, buildUnifiedExportPrompt, buildUnifiedFollowUpExportPrompt, checkReadingFacts, extractDirectionAndProse, tokenizeLineMentions } from '../ai/unified.js';
import { annotateGanzhiDay, annotateShichen, stripMarkdown } from '../ai/text.js';
import { currentReplyStyleLabel, currentRoleCustomSnapshot, currentRoleLabel, currentStyleCustomSnapshot } from '../ai/preferences.js';
import { castStore } from '../app/cast-store.js';
import { clearActiveConversationStorage } from '../storage/conversation.js';
import { copyTextToClipboard } from './helpers.js';
import { state } from '../app/state.js';
import { archiveUnifiedReading } from '../storage/unified-reading-history.js';
import { renderHistory, renderStats } from './history-view.js';
import { loadHistory } from '../storage/history.js';
import { canRegister } from '../storage/judgment-registration.js';
import { feedbackSnapshot } from '../storage/outcome-feedback.js';
import { initializeBackground, selectedBackground, clearBackground } from './background.js';
import { renderBackgroundSources } from '../ai/output/background-view.js';
import { isOffline, offlineMessage } from '../pwa/connectivity.js';

let session = null, pending = null, busy = false, epoch = 0;
let renderedSession = null;
const readingProviders = new WeakMap();
const el = id => document.getElementById(id);

function status(text, completed = false) {
  const node = el('readingStatus');
  if (!node) return;
  node.textContent = text;
  node.classList.toggle('reading-status-complete', completed);
}

function persist() {
  if (!session) return;
  if (!archiveUnifiedReading(session, pending)) status('历史记录保存失败，请复制对话留存。');
  renderStats();
  renderHistory();
  const record = loadHistory().find(item => item.id === session.historyId);
  const reg = el('readingRegistration');
  const canReview = record && feedbackSnapshot(record);
  const canPreRegister = canReview && canRegister(record);
  reg.hidden = !canReview;
  reg.querySelector('summary').firstChild.textContent = canPreRegister ? '本地判断登记' : '结果反馈';
  const btn = el('openReadingRegistrationBtn');
  btn.textContent = canPreRegister ? '到卦簿登记这一卦' : '到卦簿记录结果';
  btn.dataset.historyId = session.historyId;
}

function appendTokenizedText(target, text) {
  const doc = target.ownerDocument;
  const { tokens } = tokenizeLineMentions(text);
  const frag = doc.createDocumentFragment();
  for (const token of tokens) {
    if (token.type === 'line') {
      const span = doc.createElement('span');
      span.className = 'reading-line-mention';
      span.textContent = token.value;
      frag.append(span);
    } else {
      frag.append(doc.createTextNode(token.value));
    }
  }
  target.append(frag);
}

function renderProseWithLead(container, prose) {
  const doc = container.ownerDocument;
  const p = doc.createElement('p');
  p.className = 'reading-conclusion reading-prose';
  const firstParagraph = prose.split(/\r?\n[^\S\r\n]*\r?\n/, 1)[0];
  const sentences = [...firstParagraph.matchAll(/[。！？!?]+[”’」』）]*/g)].slice(0, 2);
  const shortEnd = sentences.map(match => match.index + match[0].length).filter(end => end <= 110).at(-1);
  const end = shortEnd ?? (firstParagraph.length <= 110 ? firstParagraph.length : 0);
  if (!end) {
    appendTokenizedText(p, prose);
    return p;
  }
  const lead = doc.createElement('span');
  lead.className = 'reading-lead conclusion-lead balance-text';
  appendTokenizedText(lead, prose.slice(0, end));
  p.append(lead);
  appendTokenizedText(p, prose.slice(end));
  return p;
}

function renderThinkingDisclosure(doc, reasoningText, { open = false } = {}) {
  const details = doc.createElement('details');
  details.className = 'reading-thinking acc-card';
  if (open) details.open = true;
  const summary = doc.createElement('summary');
  summary.className = 'acc-trigger';
  const label = doc.createElement('span');
  label.textContent = '查看思考过程';
  const plus = doc.createElement('span');
  plus.className = 'acc-plus';
  plus.setAttribute('aria-hidden', 'true');
  plus.textContent = '+';
  summary.append(label, plus);
  const expand = doc.createElement('div');
  expand.className = 'accordion-expand';
  const inner = doc.createElement('div');
  inner.className = 'accordion-inner';
  const body = doc.createElement('div');
  body.className = 'acc-body';
  const pre = doc.createElement('pre');
  pre.className = 'reading-thinking-body';
  pre.textContent = reasoningText;
  body.append(pre);
  inner.append(body);
  expand.append(inner);
  details.append(summary, expand);
  return details;
}

function renderTurnCard(turn, canonical, { animate = true, thinkingOpen = false } = {}) {
  const doc = document;
  const block = doc.createElement('article');
  block.className = animate ? 'reading-block stagger-in' : 'reading-block';
  if (animate) block.style.setProperty('--d', '1');

  const question = doc.createElement('h3');
  question.textContent = `问：${turn.question}`;
  block.append(question);

  const result = doc.createElement('div');
  result.className = 'reading-body';

  if (turn.backgroundSearch) {
    const bgDetails = doc.createElement('details');
    bgDetails.className = 'background-result acc-card';
    const bgSummary = doc.createElement('summary');
    bgSummary.className = 'acc-trigger';
    const bgLabel = doc.createElement('span');
    bgLabel.textContent = '查看本轮公开背景与来源';
    const bgPlus = doc.createElement('span');
    bgPlus.className = 'acc-plus';
    bgPlus.setAttribute('aria-hidden', 'true');
    bgPlus.textContent = '+';
    bgSummary.append(bgLabel, bgPlus);
    const bgExpand = doc.createElement('div');
    bgExpand.className = 'accordion-expand';
    const bgInner = doc.createElement('div');
    bgInner.className = 'accordion-inner';
    const bgBody = doc.createElement('div');
    bgBody.className = 'acc-body';
    renderBackgroundSources(bgBody, turn.backgroundSearch);
    bgInner.append(bgBody);
    bgExpand.append(bgInner);
    bgDetails.append(bgSummary, bgExpand);
    result.append(bgDetails);
  }

  if (turn.reasoningText) {
    result.append(renderThinkingDisclosure(doc, turn.reasoningText, { open: thinkingOpen }));
  }

  const { directionLabel, prose } = extractDirectionAndProse(turn.text);
  if (directionLabel) {
    const row = doc.createElement('p');
    row.className = 'reading-direction-row';
    const pill = doc.createElement('span');
    pill.className = 'reading-direction-pill';
    pill.textContent = directionLabel;
    const note = doc.createElement('span');
    note.className = 'reading-note';
    note.textContent = '属于 AI 推论';
    row.append(pill, note);
    result.append(row);
  }

  result.append(renderProseWithLead(result, prose));

  const { lines } = tokenizeLineMentions(prose);
  if (lines.length && canonical?.meta?.cast_id) {
    const links = doc.createElement('div');
    links.className = 'reading-line-links';
    links.setAttribute('role', 'group');
    links.setAttribute('aria-label', '关联爻位');
    for (const line of lines) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'reading-line-chip cite-pill';
      button.textContent = `第 ${line} 爻`;
      button.dataset.line = String(line);
      button.dataset.cast = canonical.meta.cast_id;
      button.setAttribute('aria-pressed', 'false');
      links.append(button);
    }
    result.append(links);
  }

  if (turn.warnings?.length) {
    const notice = doc.createElement('p');
    notice.className = 'reading-fact-notice';
    notice.textContent = `提示：${turn.warnings.join('；')}，请以左侧排盘为准。`;
    result.append(notice);
  }

  if (turn.usage) {
    const usage = doc.createElement('p');
    usage.className = 'reading-note';
    if (turn.usage.provider === 'compatible') {
      usage.textContent = `${turn.usage.total === null ? '未返回用量' : `解读调用 ${turn.usage.total} tokens`} · ${COMPATIBLE_BILLING}。`;
    } else if (turn.usage.interrupted && !turn.usage.usageKnown) {
      usage.textContent = `已保留已生成内容 · 耗时 ${turn.usage.seconds.toFixed(1)}s · 用量未收全，费用未知。`;
    } else {
      usage.textContent = `耗时 ${turn.usage.seconds.toFixed(1)}s · ${turn.usage.total} tokens · 约 ¥${turn.usage.cost.toFixed(4)} · 以 DeepSeek 账单为准${turn.backgroundSearch ? ' · 背景查询费用另计' : ''}`;
    }
    result.append(usage);
  } else if (turn.source === 'external') {
    const ext = doc.createElement('p');
    ext.className = 'reading-note';
    ext.textContent = '外部 AI 回复 · 本站未产生 API 费用。';
    result.append(ext);
  }

  block.append(result);
  return block;
}

function render() {
  const root = el('readingPanel');
  root.hidden = !session;
  if (!session) return;
  const turnsRoot = el('readingTurns');
  if (renderedSession !== session) {
    turnsRoot.replaceChildren();
    renderedSession = session;
  }
  const existing = turnsRoot.querySelectorAll(':scope > article:not(.is-streaming):not(.is-error)').length;
  for (const turn of session.turns.slice(existing)) {
    turnsRoot.append(renderTurnCard(turn, session.canonical));
  }
  const exportArea = el('readingExportArea');
  exportArea.hidden = !pending;
  el('readingPrompt').value = pending
    ? (pending.isFollowUp
        ? buildUnifiedFollowUpExportPrompt(session.canonical, session.turns, pending.question, { backgroundSearch: pending.backgroundSearch })
        : buildUnifiedExportPrompt(session.canonical, { backgroundSearch: pending.backgroundSearch }))
    : '';
  el('readingFollowArea').hidden = !session.turns.length || !!pending;
  el('readingPaste').value = '';
  el('readingCopyAll').hidden = !session.turns.length;
  el('readingStorageNote').hidden = !session.turns.length && !pending;
}

function createLiveStreamingCard(questionText) {
  const turnsRoot = el('readingTurns');
  turnsRoot.querySelectorAll(':scope > article.is-error').forEach(node => node.remove());
  const doc = document;
  const block = doc.createElement('article');
  block.className = 'reading-block is-streaming stagger-in';
  const qEl = doc.createElement('h3');
  qEl.textContent = `问：${questionText}`;
  const thinkingStatus = doc.createElement('p');
  thinkingStatus.className = 'reading-thinking-status';
  thinkingStatus.textContent = '正在思考中… 0s';
  const thinkingFold = renderThinkingDisclosure(doc, '');
  thinkingFold.hidden = true;
  const thinkingBody = thinkingFold.querySelector('.reading-thinking-body');

  const body = doc.createElement('div');
  body.className = 'reading-body';
  const prose = doc.createElement('p');
  prose.className = 'reading-conclusion reading-prose';
  const cursor = doc.createElement('span');
  cursor.className = 'convo-cursor';
  cursor.textContent = '▍';
  prose.append(cursor);
  body.append(thinkingStatus, thinkingFold, prose);
  block.append(qEl, body);
  turnsRoot.append(block);

  const startedAt = Date.now();
  let ticking = true;
  const timer = setInterval(() => {
    if (!ticking) return;
    const secs = Math.floor((Date.now() - startedAt) / 1000);
    thinkingStatus.textContent = thinkingFold.hidden ? `正在思考中… ${secs}s` : `正在推演思考… ${secs}s`;
  }, 1000);

  let latestReasoning = '';
  const stopTimer = () => {
    if (ticking) { ticking = false; clearInterval(timer); }
  };
  return {
    block,
    onReasoning(_delta, fullReasoning) {
      latestReasoning = fullReasoning;
      thinkingFold.hidden = false;
      thinkingBody.textContent = fullReasoning;
    },
    onDelta(_delta, fullSoFar) {
      stopTimer();
      thinkingStatus.hidden = true;
      const clean = annotateGanzhiDay(annotateShichen(stripMarkdown(fullSoFar)));
      const { prose: displayProse } = extractDirectionAndProse(clean);
      prose.textContent = displayProse;
      prose.append(cursor);
    },
    getReasoning() { return latestReasoning; },
    finish(turn, canonical) {
      stopTimer();
      cursor.remove();
      const thinkingOpen = !thinkingFold.hidden && thinkingFold.open;
      const card = renderTurnCard(turn, canonical, { animate: false, thinkingOpen });
      block.replaceWith(card);
    },
    cleanup(errorMessage = null) {
      stopTimer();
      cursor.remove();
      if (errorMessage) {
        block.classList.remove('is-streaming');
        block.classList.add('is-error');
        thinkingStatus.hidden = false;
        thinkingStatus.className = 'convo-feedback';
        thinkingStatus.textContent = errorMessage;
      } else {
        block.remove();
      }
    },
  };
}

export function clearReading() {
  epoch++;
  session = null;
  pending = null;
  renderedSession = null;
  try { localStorage.removeItem('liuyao_structured_reading_v1'); } catch {}
  const registration = el('readingRegistration');
  if (registration) { registration.hidden = true; registration.open = false; }
  if (el('readingPanel')) {
    el('readingPanel').hidden = true;
    el('readingTurns').replaceChildren();
  }
}

async function exclusive(work) {
  if (busy) return;
  busy = true;
  const controls = [...document.querySelectorAll('button,input,select,textarea')].filter(n => n.id !== 'stopGenBtn');
  const previous = controls.map(n => n.disabled);
  controls.forEach(n => { n.disabled = true; });
  try {
    await work();
  } catch (e) {
    el('readingPanel').hidden = false;
    status(isOffline() ? offlineMessage : e.message || '操作失败，请稍后重试。');
  } finally {
    controls.forEach((n, i) => { n.disabled = previous[i]; });
    busy = false;
  }
}

async function request(questionText, { isFollowUp = false, backgroundSearch = null } = {}) {
  const activeSession = session, requestEpoch = epoch;
  const provider = activeProvider(), identity = providerIdentity(provider);
  const previous = readingProviders.get(session);
  if (previous && previous !== identity) throw Error('接口或模型已切换，请先重新开始解读，再继续追问。');

  const controller = new AbortController();
  state.activeAbortController = controller;
  el('stopGenBtn').disabled = false;
  el('stopGenBtn').style.display = 'inline-flex';
  status(`正在调用 ${providerDisplayName(provider)} 解读…`);

  el('readingPanel').hidden = false;
  const live = createLiveStreamingCard(questionText);
  try {
    const result = isFollowUp
      ? await followUpUnifiedWithProvider(questionText, { onDelta: live.onDelta, onReasoning: live.onReasoning, signal: controller.signal })
      : await interpretUnifiedWithProvider(questionText, session.canonical, { onDelta: live.onDelta, onReasoning: live.onReasoning, signal: controller.signal, backgroundSearch });
    if (epoch !== requestEpoch || session !== activeSession) {
      live.cleanup();
      return;
    }
    readingProviders.set(session, identity);
    const { warnings } = checkReadingFacts(result.text, session.canonical);
    const turn = {
      question: questionText,
      text: result.text,
      source: 'api',
      backgroundSearch,
      reasoningText: live.getReasoning(),
      warnings,
      usage: {
        total: result.totalTokens,
        cost: result.costYuan,
        seconds: result.elapsedSeconds,
        ...(result.provider === 'compatible' ? { provider: 'compatible' } : {}),
        interrupted: !!result.interrupted,
        usageKnown: !!result.usageKnown,
      },
    };
    session.turns.push(turn);
    pending = null;
    live.finish(turn, session.canonical);
    render();
    const turnHint = session.turns.length >= 8 ? '（本卦已连续对话较多轮，如换新事建议新起一卦）' : '';
    status(result.interrupted ? `解读未完整结束，已保留收到的内容。${turnHint}` : `解读完成。${turnHint}`, !result.interrupted);
    persist();
  } catch (err) {
    live.cleanup(isOffline() ? offlineMessage : err?.message || '本次生成未完成');
    throw err;
  } finally {
    state.activeAbortController = null;
    el('stopGenBtn').style.display = 'none';
  }
}

export async function startReading(canonical, kind, options = {}) {
  await exclusive(async () => {
    const backgroundSearch = Object.hasOwn(options, 'backgroundSearch')
      ? options.backgroundSearch
      : selectedBackground(canonical.question.text);
    clearReading();
    clearActiveConversationStorage();
    state.currentConversation = null;
    session = {
      historyId: `reading-${globalThis.crypto.randomUUID()}`,
      historySuppressed: false,
      canonical: structuredClone(canonical),
      roleLabel: currentRoleLabel(),
      styleLabel: currentReplyStyleLabel(),
      roleCustomText: currentRoleCustomSnapshot(),
      styleCustomText: currentStyleCustomSnapshot(),
      turns: [],
    };
    render();
    if (kind === 'api') {
      await request(canonical.question.text, { isFollowUp: false, backgroundSearch });
    } else {
      pending = { question: canonical.question.text, backgroundSearch, isFollowUp: false };
      render();
      status('已生成提示词，复制后发送给外部 AI，再把回复贴回下方即可。');
      persist();
    }
    const panel = el('readingPanel');
    if (kind !== 'api' || !showWorkbenchReading(panel)) panel.scrollIntoView({ block: 'nearest' });
  });
}

export function initializeReading() {
  initializeBackground();
  document.addEventListener('history:deleted', ({ detail }) => {
    if (session && (detail.all || detail.id === session.historyId)) {
      session.historySuppressed = true;
      persist();
    }
  });
  const syncSettings = () => {
    const hideEffort = activeProvider().id !== 'deepseek';
    for (const id of ['roleSelect', 'customRoleInput']) {
      const node = el(id);
      if (node) node.disabled = false;
    }
    el('roleSelect')?.closest('.settings-group')?.removeAttribute('hidden');
    if (el('customRoleWrap') && el('roleSelect')?.value === 'custom') el('customRoleWrap').hidden = false;
    if (el('effortSelect')) {
      el('effortSelect').disabled = hideEffort;
      el('effortSelect').closest('.settings-group').hidden = hideEffort;
    }
  };
  document.addEventListener('reading:reset', clearReading);

  el('readingCopyPrompt').addEventListener('click', async () => {
    try { await copyTextToClipboard(el('readingPrompt').value); status('已复制。打开常用的 AI，粘贴到对话框并发送。'); }
    catch { status('自动复制失败，请选中文字手动复制。'); }
  });
  el('readingCopyAll').addEventListener('click', async () => {
    const full = session?.turns.map(t => `问：${t.question}\n\n${t.text}`).join('\n\n────────\n\n') || '';
    try { await copyTextToClipboard(full); status('已复制本次对话。'); }
    catch { status('自动复制失败，请选中文字手动复制。'); }
  });
  el('readingClear').addEventListener('click', () => {
    clearReading();
    clearBackground();
    clearActiveConversationStorage();
    state.currentConversation = null;
    status('已清空本次解读。');
  });
  el('readingImport').addEventListener('click', () => exclusive(async () => {
    if (!pending || !session) throw Error('请先生成本轮提示词。');
    const raw = el('readingPaste').value.trim();
    if (!raw) throw Error('请先贴回外部 AI 的回复。');
    const cleanText = annotateGanzhiDay(annotateShichen(stripMarkdown(raw)));
    const isFollowUp = !!pending.isFollowUp;
    adoptExternalUnifiedTurn(pending.question, session.canonical, cleanText, {
      backgroundSearch: pending.backgroundSearch,
      isFollowUp,
    });
    const { warnings } = checkReadingFacts(cleanText, session.canonical);
    session.turns.push({
      question: pending.question,
      text: cleanText,
      source: 'external',
      backgroundSearch: pending.backgroundSearch,
      reasoningText: '',
      warnings,
      usage: null,
    });
    pending = null;
    render();
    status('已整理并显示外部 AI 解读，可继续追问或登记判断。', true);
    persist();
    showWorkbenchReading(el('readingPanel'));
  }));
  el('readingCancelExport').addEventListener('click', () => {
    pending = null;
    render();
    persist();
    status('已取消等待外部回复。');
  });

  for (const [id, kind] of [['readingFollowApi', 'api'], ['readingFollowExport', 'external']]) {
    el(id).addEventListener('click', () => exclusive(async () => {
      if (kind === 'api' && isOffline()) { status(offlineMessage); return; }
      const q = el('readingFollow').value.trim();
      if (!q) { status('请先填写想追问的内容。'); el('readingFollow').focus(); return; }
      if (!session) throw Error('请先开始解读。');
      if (kind === 'api') {
        await request(q, { isFollowUp: true });
      } else {
        pending = { question: q, backgroundSearch: null, isFollowUp: true };
        render();
        status('追问提示词已包含本卦与既有问答，贴回自然语言回复即可继续。');
        persist();
      }
      el('readingFollow').value = '';
      el('readingFollow').dispatchEvent(new Event('input'));
    }));
  }

  document.addEventListener('ai-provider:change', syncSettings);
  syncSettings();
}
