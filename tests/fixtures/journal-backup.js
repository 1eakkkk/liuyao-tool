import { hashOutput } from '../../src/ai/output/context.js';
import { JIAZI60 } from '../../src/core/constants.js';
import { buildCanonicalCast } from '../../src/core/normalize.js';
import { lineFromSum } from '../../src/core/physics.js';
import { LS_KEY_HISTORY, buildHistoryCastSnapshot } from '../../src/storage/history.js';
import { REGISTRATION_KEY } from '../../src/storage/judgment-registration.js';
import { FEEDBACK_KEY, feedbackSnapshot } from '../../src/storage/outcome-feedback.js';

export async function journalFixture() {
  const now = new Date('2026-12-02T04:23:00.000Z');
  const question = '接下来如何安排读书计划？';
  const cast = buildCanonicalCast({
    lines: [8,9,7,8,9,8].map(lineFromSum), question, source: 'manual',
    castId: 'journal-test-cast', createdAt: now.getTime() - 35000,
    calendar: {now, day: JIAZI60[0], ymh: {yearLabel: '丙午', monthLabel: '己亥', hourLabel: '庚午'}, dateText: '公历：2026年12月2日'},
  });
  const record = {
    id: 'journal-demo', ts: now.getTime(), type: 'structured', readingMode: 'structured', question,
    cast: buildHistoryCastSnapshot(cast), totalTokens: 250, costYuan: 0.01,
    firstReading: {status: 'validated', contextId: 'demo-context', prompt: 'reading-production-4'},
    turns: [
      {role: 'user', text: question}, {role: 'assistant', text: '每周读一章，把读过的内容记下来。'},
      {role: 'user', text: '应该怎么复盘？'}, {role: 'assistant', text: '周末回看笔记。'},
    ],
  };
  const snapshot = feedbackSnapshot(record);
  const snapshotHash = await hashOutput(snapshot);
  const result = {outcome: 'partial', note: '完成一部分，已保留笔记。', observedOn: '2026-12-02'};
  const registeredAt = now.toISOString();
  const fixed = {
    id: 'judgment-demo', kind: 'local_judgment_registration', historyId: record.id, snapshot, snapshotHash,
    versions: record.firstReading, claim: '每周能读一章', criterion: '以留下的笔记为准',
    deadline: '2026-12-12', registeredAt, registeredOn: '2026-12-02',
  };
  const registration = {...fixed, registrationHash: await hashOutput(fixed), observations: [{...result, recordedAt: registeredAt}]};
  const feedback = {historyId: record.id, kind: 'retrospective_user_feedback', snapshot, snapshotHash, ...result, createdAt: registeredAt, updatedAt: registeredAt};
  const stores = {
    [LS_KEY_HISTORY]: JSON.stringify([record]),
    [REGISTRATION_KEY]: JSON.stringify({version: 1, entries: [registration]}),
    [FEEDBACK_KEY]: JSON.stringify({version: 1, entries: [feedback]}),
  };
  return {record, registration, feedback, stores};
}
