import { HISTORY_MAX, loadHistory, saveHistory, buildHistoryCastSnapshot, loadLifetimeStats } from './history.js';
import { backgroundText } from '../ai/output/background-view.js';

function sameCast(record, cast) {
  return record.id != null && !!cast.meta.cast_id && record.cast?.canonical?.meta?.cast_id === cast.meta.cast_id;
}

export function findSavedPlate(list, cast) {
  return list.slice().reverse().find(record => sameCast(record, cast) && record.question === cast.question.text);
}

export function savePlate(cast) {
  const list = loadHistory();
  const existing = findSavedPlate(list, cast);
  if (existing) return { id: String(existing.id), existing: true };
  if (list.length >= HISTORY_MAX) return { error: '卦簿已满，请先备份并整理旧记录。' };
  const ts = Date.now();
  const id = 'reading-' + cast.meta.cast_id + '-' + ts;
  const question = cast.question.text;
  const record = { id, ts, type: 'plate', question, cast: buildHistoryCastSnapshot(cast),
    turns: [{role:'user', text:question, ts}] };
  if (!saveHistory([...list, record])) return { error: '未能保存，请检查浏览器存储空间。' };
  return { id, existing: false };
}

export function archiveUnifiedReading(session, pending = null) {
  if (session.historySuppressed || (!session.turns.length && !pending)) return true;
  const list = loadHistory();
  let index = list.findIndex(r => r.id === session.historyId);
  if (index < 0) {
    index = list.findIndex(r => r.type === 'plate' && sameCast(r, session.canonical) &&
      (!r.question || r.question === session.canonical.question.text));
    if (index >= 0) session.historyId = list[index].id;
  }
  const ts = index >= 0 ? list[index].ts : Date.now();
  const turns = session.turns.flatMap(turn => [
    { role: 'user', text: turn.question, ts },
    { role: 'assistant', text: turn.text, ts },
  ]);
  if (pending) {
    const sources = backgroundText(pending.backgroundSearch);
    turns.push({ role: 'user', text: pending.question + (sources ? '\n\n' + sources : ''), ts });
  }
  const compatible = session.turns.some(t => t.usage?.provider === 'compatible');
  const unknownTokens = compatible && session.turns.some(t => t.usage?.provider === 'compatible' && t.usage.total === null);
  const record = {
    id: session.historyId,
    ts,
    type: session.turns.length ? 'structured' : 'prompt',
    readingMode: 'structured',
    ...(session.turns.length ? { firstReading: { status: 'validated', contextId: null, prompt: 'unified-1', outputFormat: 'prose-1' } } : {}),
    question: session.canonical.question.text,
    cast: buildHistoryCastSnapshot(session.canonical),
    turns,
    ...(compatible ? { provider: 'compatible' } : {}),
    costYuan: compatible ? null : session.turns.reduce((n, t) => n + (t.usage?.cost || 0), 0),
    totalTokens: unknownTokens ? null : session.turns.reduce((n, t) => n + (t.usage?.total || 0), 0),
    externalOnly: session.turns.length > 0 && session.turns.every(t => t.source === 'external'),
    ...(session.roleLabel ? { roleLabel: session.roleLabel } : {}),
    ...(session.styleLabel ? { styleLabel: session.styleLabel } : {}),
    ...(session.roleCustomText ? { roleCustomText: session.roleCustomText } : {}),
    ...(session.styleCustomText ? { styleCustomText: session.styleCustomText } : {}),
  };
  loadLifetimeStats();
  if (index >= 0) list[index] = record; else list.push(record);
  return saveHistory(list);
}
