// @vitest-environment jsdom
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { beforeEach, test, expect } from 'vitest';
import {
  buildUnifiedExportPrompt,
  buildUnifiedFollowUpExportPrompt,
  buildUnifiedPlateText,
  buildUnifiedSystemPrompt,
  checkReadingFacts,
  extractDirectionAndProse,
  tokenizeLineMentions,
} from '../../src/ai/unified.js';
import { archiveUnifiedReading } from '../../src/storage/reading-history.js';
import { canRegister, registerJudgment } from '../../src/storage/judgment-registration.js';
import { feedbackSnapshot, saveFeedback } from '../../src/storage/outcome-feedback.js';
import { exportJournalBackup, parseJournalBackup } from '../../src/storage/journal-backup.js';
import { loadHistory } from '../../src/storage/history.js';

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const canonical = JSON.parse(fs.readFileSync('experiments/phase7/fixtures/compat-1.json', 'utf8'));

beforeEach(() => {
  localStorage.clear();
});

test('unified plate text injects plate rules, structured rules and elemental references without internal IDs', () => {
  const plate = buildUnifiedPlateText(canonical, { includeShareHeader: true });
  expect(plate).toContain('【盘面格局与局部规则（程序已核对）】');
  expect(plate).toContain('【基础五行生克对照（仅标方向，不单独定吉凶）】');
  expect(plate).toContain('本盘规则标注');
  expect(plate).not.toContain('fact:/lines/');
  expect(plate).not.toContain('response_schema');
  expect(plate).not.toContain('structured-selection-2');

  const sys = buildUnifiedSystemPrompt();
  expect(sys).toContain('【断卦参考表】');
  expect(sys).toContain('【补充实战要求】');

  const exported = buildUnifiedExportPrompt(canonical);
  expect(exported).toContain('不要输出 JSON');
  expect(exported).not.toContain('```json');
});

test('tokenizeLineMentions matches single lines safely and rejects plural/modifier prefixes', () => {
  const positive = tokenizeLineMentions('先看初爻与第2爻，再看三爻、第四爻、五爻及上爻，还有第6爻。');
  expect(positive.lines).toEqual([1, 2, 3, 4, 5, 6]);
  expect(positive.tokens.filter(t => t.type === 'line').map(t => t.line)).toEqual([1, 2, 3, 4, 5, 6, 6]);

  const excluded = tokenizeLineMentions('六爻皆静，前三爻得力，另五爻休囚，二三爻相生，共二爻发动，其余三爻不动，动爻静爻世爻应爻均不误标。');
  expect(excluded.lines).toEqual([]);
  expect(excluded.tokens.filter(t => t.type === 'line')).toEqual([]);

  const xss = tokenizeLineMentions('第1爻<img src=x onerror=alert(1)>发动');
  expect(xss.lines).toEqual([1]);
  expect(xss.tokens.map(t => t.value).join('')).toBe('第1爻<img src=x onerror=alert(1)>发动');
});

test('silent fact checker detects real conflicts and skips questions, quotes, hypotheticals and changed hexagrams', () => {
  const line1 = canonical.lines[0];
  const wrongMotion = line1.moving ? '静爻' : '动爻';
  const wrongShi = canonical.hexagram.shi_line === 1 ? 2 : 1;
  const wrongGua = canonical.hexagram.primary.name === '乾为天' ? '坤为地' : '乾为天';

  const conflict = checkReadingFacts(
    `第1爻为${wrongMotion}。世爻在第${wrongShi}爻。本卦为${wrongGua}。`,
    canonical,
  );
  expect(conflict.warnings.length).toBeGreaterThanOrEqual(3);

  const nonStandardDesc = checkReadingFacts('本卦为六冲卦，亦可视作静卦参考。', canonical);
  expect(nonStandardDesc.warnings.some(w => w.includes('本卦实际为'))).toBe(false);

  const skipped = checkReadingFacts(
    `如果第1爻为${wrongMotion}怎么办？变卦中第1爻为${wrongMotion}。并非本卦为${wrongGua}？“第1爻为${wrongMotion}”只是假设。`,
    canonical,
  );
  expect(skipped.warnings).toEqual([]);
});

test('extractDirectionAndProse parses optional tendency pill and falls back gracefully', () => {
  const withTag = extractDirectionAndProse('【倾向：偏有利】\n先做一个小步骤验证。');
  expect(withTag.directionLabel).toBe('偏有利');
  expect(withTag.prose).toBe('先做一个小步骤验证。');

  const withoutTag = extractDirectionAndProse('直接先说结论，这件事可以试一试。');
  expect(withoutTag.directionLabel).toBeNull();
  expect(withoutTag.prose).toBe('直接先说结论，这件事可以试一试。');
});

test('unified external paste-back unlocks judgment registration, outcome feedback and journal backup roundtrip', async () => {
  const session = {
    historyId: 'reading-unified-test-1',
    historySuppressed: false,
    canonical: structuredClone(canonical),
    roleLabel: '沉稳直断',
    styleLabel: '精简',
    roleCustomText: '',
    styleCustomText: '',
    turns: [
      {
        question: canonical.question.text,
        text: '先做一个最小可用版本，再根据反馈调整。',
        source: 'external',
      },
    ],
  };
  expect(archiveUnifiedReading(session)).toBe(true);

  const record = loadHistory().find(r => r.id === session.historyId);
  expect(record).toBeTruthy();
  expect(canRegister(record)).toBe(true);
  expect(feedbackSnapshot(record)?.answer).toBe('先做一个最小可用版本，再根据反馈调整。');

  const futureDay = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  expect(await registerJudgment(record, {
    claim: '七天内完成原型验证',
    criterion: '原型可运行',
    deadline: futureDay,
    notOccurred: true,
  })).toBe(true);

  const exported = await exportJournalBackup();
  expect(exported).toBeTruthy();
  const parsed = await parseJournalBackup(exported);
  expect(parsed.history).toHaveLength(1);
  expect(parsed.registrations).toHaveLength(1);

  // Also test follow-up export prompt and outcome feedback on another record
  const session2 = { ...session, historyId: 'reading-unified-test-2' };
  expect(archiveUnifiedReading(session2)).toBe(true);
  const record2 = loadHistory().find(r => r.id === session2.historyId);
  expect(await saveFeedback(record2, { outcome: 'matches', note: '已按计划落地', observedOn: futureDay })).toBe(true);
  const followPrompt = buildUnifiedFollowUpExportPrompt(canonical, session.turns, '第二步怎么做？');
  expect(followPrompt).toContain('第二步怎么做？');
  expect(followPrompt).toContain('先做一个最小可用版本');
});

test('silent fact checker catches changed hexagram and line-rule hallucinations without false positives', () => {
  const staticCast = structuredClone(canonical);
  staticCast.lines = staticCast.lines.map(l => ({ ...l, moving: false, changed: null }));
  staticCast.hexagram.changed = null;
  const wrongStaticChanged = checkReadingFacts('变卦为乾为天。', staticCast);
  expect(wrongStaticChanged.warnings.some(w => w.includes('静卦'))).toBe(true);

  const movingCast = structuredClone(canonical);
  movingCast.hexagram.primary = { ...movingCast.hexagram.primary, name: '水风井' };
  movingCast.hexagram.changed = { name: '地雷复' };
  movingCast.lines[0].moving = true;
  movingCast.lines[0].yin_yang = 'yin';
  const wrongChanged = checkReadingFacts('变卦为坤为地。本卦为六冲卦。第1爻临月破。第2爻化进神。第3爻化回头克。', movingCast);
  expect(wrongChanged.warnings.some(w => w.includes('变卦实际为'))).toBe(true);
  expect(wrongChanged.warnings.some(w => w.includes('并非六冲卦'))).toBe(true);
  expect(wrongChanged.warnings.some(w => w.includes('第 1 爻并非月破'))).toBe(true);
  expect(wrongChanged.warnings.some(w => w.includes('第 2 爻并非化进神'))).toBe(true);
  expect(wrongChanged.warnings.some(w => w.includes('第 3 爻并非回头克'))).toBe(true);

  const safeNegation = checkReadingFacts('第1爻未月破，第2爻不化进神，变卦为六冲卦，若第3爻化回头克则需留意。', movingCast);
  expect(safeNegation.warnings).toEqual([]);
});
