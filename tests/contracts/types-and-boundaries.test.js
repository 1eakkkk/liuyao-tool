// @vitest-environment node
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCanonicalCast, assertCanonicalCast, toLegacyCast, normalizeLegacyCast } from '../../src/core/normalize.js';
import { lineFromSum } from '../../src/core/physics.js';
import { JIAZI60 } from '../../src/core/constants.js';
import { buildYearMonthHourPillars, buildDateDisplayText } from '../../src/core/ganzhi.js';
import { evaluateRules } from '../../src/rules/engine.js';
import { RULES, RULESET_VERSION } from '../../src/rules/registry.js';
import { assertRuleResult } from '../../src/rules/schema.js';
import { migrateStorage, canWriteStoredJson } from '../../src/storage/versions.js';
import { LS_KEY_HISTORY, LS_KEY_LIFETIME_STATS, HISTORY_MAX } from '../../src/storage/history.js';
import { LS_KEY_CAST_LOG } from '../../src/storage/cast-log.js';
import { REGISTRATION_KEY } from '../../src/storage/judgment-registration.js';
import { FEEDBACK_KEY } from '../../src/storage/outcome-feedback.js';
import { readCorpus, loadCorpus } from '../../src/knowledge/load.js';
import { validateCorpus } from '../../src/knowledge/validate.js';

const repo = fileURLToPath(new URL('../../', import.meta.url));

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

test('src/types.d.ts and jsconfig.json declare canonical, legacy, rule, structured-selection-2, history, quota, and storage key contracts', () => {
  const dts = fs.readFileSync(path.join(repo, 'src/types.d.ts'), 'utf8');
  for (const name of [
    'export interface CanonicalCast',
    'export interface CanonicalLine',
    'export interface LegacyCast',
    'export interface RuleHit',
    'export interface RuleResult',
    'export interface StructuredSelection2',
    'export interface CastQuota',
    'export interface HistoryRecord',
    'export interface JournalBackupEnvelope',
    'export interface StorageKeyMap',
  ]) {
    expect(dts).toContain(name);
  }
  const jsconfig = JSON.parse(fs.readFileSync(path.join(repo, 'jsconfig.json'), 'utf8'));
  expect(jsconfig.include).toEqual(expect.arrayContaining(['src/**/*.js', 'src/types.d.ts']));
});

test('CanonicalCast 1.0, LegacyCast projection, and 25-rule r1 engine satisfy strict structural, purity, and round-trip contracts', () => {
  expect(RULESET_VERSION).toBe('r1');
  expect(RULES).toHaveLength(25);
  expect(RULES.filter(r => r.origin === 'canonical_annotation')).toHaveLength(18);
  expect(RULES.filter(r => r.origin === 'shared_core_function')).toHaveLength(5);
  expect(RULES.filter(r => r.origin === 'derived_relation')).toHaveLength(2);

  const lines = [7, 8, 9, 7, 6, 8].map(lineFromSum);
  const now = new Date('2026-09-15T12:00:00+08:00');
  const day = JIAZI60[0];
  const calendar = {
    now,
    day,
    ymh: buildYearMonthHourPillars(day.stem, now),
    dateText: buildDateDisplayText(now),
  };
  const canonical = buildCanonicalCast({
    lines,
    source: 'manual',
    calendar,
    daySelectionMode: 'date',
    question: '契约校验问题',
    createdAt: 1757908800000,
    castId: 'contract-test-1',
  });
  expect(assertCanonicalCast(canonical)).toBe(canonical);
  expect(canonical.schema_version).toBe('1.0');
  expect(canonical.lines).toHaveLength(6);
  expect(canonical.lines.map(l => l.position)).toEqual([1, 2, 3, 4, 5, 6]);

  const legacy = toLegacyCast(canonical);
  expect(legacy.guaName).toBe(canonical.hexagram.primary.name);
  expect(legacy.lines).toHaveLength(6);
  expect(normalizeLegacyCast({ ...legacy, canonical })).toEqual(canonical);

  const frozenCanonical = deepFreeze(structuredClone(canonical));
  const rulesA = evaluateRules(frozenCanonical);
  const rulesB = evaluateRules(frozenCanonical);
  expect(assertRuleResult(rulesA)).toBe(rulesA);
  expect(rulesA).toEqual(rulesB);
  expect(rulesA.schema_version).toBe('1.0');
  expect(rulesA.ruleset_version).toBe('r1');
});

test('storage key constants and lazy read-only migrateStorage preserve backward compatibility and corrupt-JSON safety', () => {
  expect(LS_KEY_HISTORY).toBe('liuyao_interpret_history');
  expect(LS_KEY_LIFETIME_STATS).toBe('liuyao_lifetime_stats');
  expect(LS_KEY_CAST_LOG).toBe('liuyao_cast_log');
  expect(REGISTRATION_KEY).toBe('liuyao_judgment_registrations_v1');
  expect(FEEDBACK_KEY).toBe('liuyao_outcome_feedback_v1');
  expect(HISTORY_MAX).toBe(200);

  let writes = 0;
  const store = new Map([
    ['liuyao_interpret_history', JSON.stringify([{ id: 'old-1', question: '旧扁平记录', text: '旧回答', ts: 1700000000000 }])],
    ['liuyao_active_conversation', '{corrupt-json'],
  ]);
  const mockStorage = {
    getItem: k => store.get(k) ?? null,
    setItem: () => { writes++; },
  };
  const migrated = migrateStorage(mockStorage);
  expect(writes).toBe(0);
  expect(migrated.history).toHaveLength(1);
  expect(migrated.errors).toEqual(['liuyao_active_conversation']);
  expect(canWriteStoredJson('liuyao_interpret_history', mockStorage)).toBe(true);
  expect(canWriteStoredJson('liuyao_active_conversation', mockStorage)).toBe(false);
});

test('offline knowledge corpora maintain pinned SHA-256 hashes and 7 admitted / 3 source_checked boundary', () => {
  const registryOpts = { ruleIds: RULES.map(r => r.rule_id), rulesetVersion: RULESET_VERSION };
  const rawHardened = readCorpus({ version: 'phase8a-month-combine-hardening-1' });
  const validation = validateCorpus(rawHardened, { ...registryOpts, requireImageWitness: true });
  expect(validation.valid).toBe(true);
  expect(validation.admitted.units).toHaveLength(7);
  expect(validation.excluded).toHaveLength(3);

  const hardened = loadCorpus({ version: 'phase8a-month-combine-hardening-1' }, registryOpts);
  const historical = loadCorpus({ version: 'phase7.1-initial-1' }, registryOpts);
  expect(hardened.corpus_hash).toBe('sha256:aa3522aebb7e4ad18b54e144ea26499323e55838f79856fdd59f2c53baadcda3');
  expect(historical.corpus_hash).toBe('sha256:1b24872a9533ef5d94576c2f8df3489eb221c69f7dfbf0167cdc6e00ab868729');
});
