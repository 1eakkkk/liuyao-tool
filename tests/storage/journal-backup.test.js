import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { castQuota, LS_KEY_CAST_LOG } from '../../src/storage/cast-log.js';
import { HISTORY_MAX, LS_KEY_HISTORY, LS_KEY_LIFETIME_STATS, loadHistory } from '../../src/storage/history.js';
import { REGISTRATION_KEY, loadRegistrations, registrationExport } from '../../src/storage/judgment-registration.js';
import { FEEDBACK_KEY, loadFeedback } from '../../src/storage/outcome-feedback.js';
import { exportJournalBackup, parseJournalBackup, previewJournalImport, commitJournalImport } from '../../src/storage/journal-backup.js';
import { journalFixture } from '../fixtures/journal-backup.js';

Object.defineProperty(globalThis, 'crypto', {value: webcrypto, configurable: true});
const seed = stores => Object.entries(stores).forEach(([key, raw]) => localStorage.setItem(key, raw));
const wire = data => JSON.stringify({
  kind: 'liuyao_journal_backup', version: 1, exportedAt: '2026-12-02T04:23:00.000Z',
  data: {history: [], registrations: [], feedback: [], ...data},
});
const planFor = async raw => previewJournalImport(await parseJournalBackup(raw));
const API_KEY = 'liuyao_deepseek_api_key';
const PROVIDER_KEY = 'liuyao_ai_provider_v1';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

async function backupForImport() {
  const fixture = await journalFixture();
  seed(fixture.stores);
  const raw = await exportJournalBackup();
  expect(raw).toBeTypeOf('string');
  localStorage.clear();
  return {fixture, backup: JSON.parse(raw)};
}

test('empty export produces no file data, even with access settings and cast log', async () => {
  seed({[API_KEY]: 'synthetic-key', [LS_KEY_CAST_LOG]: '[123]'});
  expect(await exportJournalBackup()).toBeNull();
  expect(localStorage.length).toBe(2);
});

test('round trip restores all three record types, filters configuration, and keeps the current quota and usage', async () => {
  const fixture = await journalFixture();
  seed({...fixture.stores, [API_KEY]: 'synthetic-export-key', [PROVIDER_KEY]: '{"baseUrl":"https://synthetic.invalid"}', [LS_KEY_CAST_LOG]: '[123]'});
  const altered = {...fixture.record, apiKey: 'embedded-test-key', cast: {...fixture.record.cast, baseUrl: 'hidden-interface'}};
  altered.cast.canonical.compatibility.extensions.baseUrl = 'hidden-extension';
  localStorage.setItem(LS_KEY_HISTORY, JSON.stringify([altered]));
  const raw = await exportJournalBackup();
  expect(raw).not.toMatch(/synthetic|embedded-test-key|hidden-interface|hidden-extension|baseUrl|apiKey|cast_log|lifetime_stats/);
  localStorage.clear();
  const current = {[API_KEY]: 'stay-local', [PROVIDER_KEY]: '{"keep":true}', [LS_KEY_CAST_LOG]: '[123,124,125]'};
  seed(current);
  const preview = await planFor(raw);
  expect(preview.summary).toMatchObject({history: 1, registrations: 1, observations: 1, feedback: 1});
  expect(localStorage.length).toBe(3);
  expect(commitJournalImport(preview)).toBe(true);
  expect(loadHistory()[0].turns).toEqual(fixture.record.turns);
  expect(loadHistory()[0].cast.canonical.meta).toEqual(fixture.record.cast.canonical.meta);
  expect(loadRegistrations().entries[0]).toMatchObject(fixture.registration);
  expect(loadFeedback().entries[0]).toEqual(fixture.feedback);
  expect(JSON.parse(localStorage.getItem(LS_KEY_LIFETIME_STATS))).toEqual({cost: 0, tokens: 0});
  for (const [key, original] of Object.entries(current)) expect(localStorage.getItem(key)).toBe(original);
  expect(castQuota(125).remaining).toBe(0);
  const repeated = await planFor(raw);
  expect(repeated.summary).toMatchObject({historyDuplicates: 1, registrationDuplicates: 1, feedbackDuplicates: 1});
  expect(repeated.writes.size).toBe(0);
});

test('stable IDs preserve legacy records without a saved ID, including incomplete old plates', async () => {
  const records = [{ts: 10, question: '旧问题', text: '旧回答', cast: {guaName: '乾为天', lines: []}}];
  const original = JSON.stringify(records);
  seed({[LS_KEY_HISTORY]: original});
  const a = await parseJournalBackup(await exportJournalBackup());
  const b = await parseJournalBackup(await exportJournalBackup());
  expect(a.history[0]).toMatchObject(records[0]);
  expect(b.history[0].id).toBe(a.history[0].id);
  expect(localStorage.getItem(LS_KEY_HISTORY)).toBe(original);
  expect((await previewJournalImport(b)).summary.historyDuplicates).toBe(1);
  localStorage.clear();
  const result = await previewJournalImport(a);
  expect(commitJournalImport(result)).toBe(true);
  expect(loadHistory()[0]).toMatchObject(records[0]);
});

test('latest 200 prevail, preserving local IDs and local entries at a tie', async () => {
  const history = Array.from({length: HISTORY_MAX}, (_, i) => ({id: i, ts: i, question: '本机历史'})).reverse();
  seed({[LS_KEY_HISTORY]: JSON.stringify(history)});
  const preview = await planFor(wire({history: [
    {id: '0', ts: 300, question: '不覆盖'},
    {id: 'tied', ts: 1, question: '同一时刻优先本机'},
    {id: 'new', ts: 250, question: '新记录'},
  ]}));
  expect(preview.summary).toMatchObject({history: 1, historyDuplicates: 1, localDropped: 1, incomingDropped: 1});
  expect(commitJournalImport(preview)).toBe(true);
  expect(loadHistory()).toHaveLength(HISTORY_MAX);
  expect(loadHistory().slice(0, 2).map(r => r.id)).toEqual([1, 2]);
  expect(loadHistory().at(-1).id).toBe('new');
});

test('registration observations merge while conflicting answers and existing feedback stay local', async () => {
  const fixture = await journalFixture();
  seed(fixture.stores);
  const a = JSON.parse(await exportJournalBackup());
  a.data.registrations[0].observations.push({...a.data.registrations[0].observations[0], note: '另一设备的新结果'});
  a.data.feedback[0].feedback.note = '另一设备修改的结果';
  const plan = await planFor(JSON.stringify(a));
  expect(plan.summary).toMatchObject({observations: 1, feedbackDuplicates: 1});
  expect(commitJournalImport(plan)).toBe(true);
  expect(loadFeedback().entries[0].note).toBe(fixture.feedback.note);
  expect(loadRegistrations().entries[0].observations.map(row => row.note)).toContain('另一设备的新结果');
  localStorage.clear();
  const record = {...fixture.record, turns: fixture.record.turns.map(t => ({...t, text: '本机不同的问答'}))};
  seed({[LS_KEY_HISTORY]: JSON.stringify([record])});
  const conflict = await planFor(JSON.stringify(a));
  expect(conflict.summary).toMatchObject({conflicts: 2, historyDuplicates: 1});
  expect(conflict.writes.size).toBe(0);
});

test.each([0, HISTORY_MAX])('the backup itself can contradict signed attachments even with %i newer rows', async newer => {
  const {backup} = await backupForImport();
  const [record] = backup.data.history;
  record.turns[1].text = '另一份首次回答';
  for (let id = 0; id < newer; id++) backup.data.history.push({id, ts: record.ts + id + 1, question: '新记录'});
  const plan = await planFor(JSON.stringify(backup));
  expect(localStorage.length).toBe(0);
  expect(plan.summary).toMatchObject({
    conflicts: 2, registrations: 0, feedback: 0, history: newer || 1, incomingDropped: newer ? 1 : 0,
  });
  expect(commitJournalImport(plan)).toBe(true);
  expect(loadHistory()).toHaveLength(newer || 1);
  expect(localStorage.getItem(REGISTRATION_KEY)).toBeNull();
  expect(localStorage.getItem(FEEDBACK_KEY)).toBeNull();
});

test('attachments follow the local first answer even when a duplicate incoming row disagrees', async () => {
  const {fixture, backup} = await backupForImport();
  backup.data.history[0].turns[1].text = '不采用的备份回答';
  seed({[LS_KEY_HISTORY]: fixture.stores[LS_KEY_HISTORY]});
  const plan = await planFor(JSON.stringify(backup));
  expect(plan.summary).toMatchObject({conflicts: 0, registrations: 1, feedback: 1, historyDuplicates: 1});
  expect(commitJournalImport(plan)).toBe(true);
  expect(localStorage.getItem(LS_KEY_HISTORY)).toBe(fixture.stores[LS_KEY_HISTORY]);
  const repeated = await planFor(JSON.stringify(backup));
  expect(repeated.summary).toMatchObject({conflicts: 0, registrationDuplicates: 1, feedbackDuplicates: 1});
  expect(repeated.writes.size).toBe(0);
});

test('orphaned registration and feedback can be recovered without an attached history record', async () => {
  const fixture = await journalFixture();
  seed(fixture.stores);
  localStorage.removeItem(LS_KEY_HISTORY);
  const raw = await exportJournalBackup();
  localStorage.clear();
  const plan = await planFor(raw);
  expect(commitJournalImport(plan)).toBe(true);
  expect(loadHistory()).toEqual([]);
  expect(loadFeedback().entries).toHaveLength(1);
  expect(loadRegistrations().entries).toHaveLength(1);
});

test('only recognized, valid backups can be previewed and the original legacy route remains distinct', async () => {
  const fixture = await journalFixture();
  seed(fixture.stores);
  const raw = await exportJournalBackup();
  const invalid = [
    '{bad', raw.replace('"version":1', '"version":2'),
    raw.replace('"costYuan":0.01', '"costYuan":0.01,"apiKey":"do-not-import"'),
    raw.replace('"role":"user"', '"role":"user","baseUrl":"do-not-import"'),
    raw.replace('"dateText":', '"extra":0,"dateText":'),
    raw.replace('"kind":"liuyao_journal_backup"', '"kind":"anything_else"'),
    raw.replace('"answer":"每周读一章，把读过的内容记下来。"', '"answer":"被改动的答案"'),
    raw.replace('"data":{', '"data":{"__proto__":{},"cast-log":[],'),
  ];
  for (const file of invalid) await expect(parseJournalBackup(file)).rejects.toThrow();
  expect(localStorage.getItem(LS_KEY_HISTORY)).toBe(fixture.stores[LS_KEY_HISTORY]);
  expect(await parseJournalBackup(JSON.stringify(registrationExport(fixture.registration)))).toBeNull();
  expect(await parseJournalBackup(JSON.stringify({version: 1, registrations: [registrationExport(fixture.registration)]}))).toBeNull();
});

test('refuses stale previews and rolls back previous writes if a later write fails', async () => {
  const {backup} = await backupForImport();
  const raw = JSON.stringify(backup);
  const stale = await planFor(raw);
  const local = JSON.stringify([{id: 'local', ts: 20, question: '预览后新增', text: '留在本机'}]);
  seed({[LS_KEY_HISTORY]: local});
  expect(commitJournalImport(stale)).toBe(false);
  expect((await planFor(raw)).summary.history).toBe(1);
  const fresh = await planFor(raw);
  const setItem = Storage.prototype.setItem;
  let writes = 0;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (++writes === 2) throw Error('quota');
    return setItem.call(this, key, value);
  });
  expect(() => commitJournalImport(fresh)).toThrow('原记录已保留');
  expect(writes).toBeGreaterThanOrEqual(2);
  expect(localStorage.getItem(LS_KEY_HISTORY)).toBe(local);
  for (const key of [LS_KEY_LIFETIME_STATS, REGISTRATION_KEY, FEEDBACK_KEY]) expect(localStorage.getItem(key)).toBeNull();
});
