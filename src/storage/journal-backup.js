import { hashOutput } from '../ai/output/context.js';
import { isCanonicalCast, toLegacyCast } from '../core/normalize.js';
import { HISTORY_MAX, LS_KEY_HISTORY, LS_KEY_LIFETIME_STATS, summarizeHistoryUsage } from './history.js';
import { migrateCastSnapshot } from './versions.js';
import {
  FEEDBACK_KEY, OUTCOMES, SNAPSHOT_CAST_FIELDS, SNAPSHOT_LINE_FIELDS,
  feedbackExport, feedbackSnapshot, loadFeedback,
} from './outcome-feedback.js';
import {
  REGISTRATION_KEY, loadRegistrations, mergeRegistrationBackup, parseRegistrationBackup,
  registrationExport, verifyRegistration,
} from './judgment-registration.js';

const KIND = 'liuyao_journal_backup';
const ENCRYPTED_KIND = 'liuyao_journal_backup_encrypted';
const VERSION = 1;
const PBKDF2_ITERATIONS = 210000;
const ENCRYPTED_AAD = new TextEncoder().encode('liuyao_journal_backup_encrypted:v1');
export const MAX_JOURNAL_BACKUP_BYTES = 8 * 1024 * 1024;
const journalKeys = [LS_KEY_HISTORY, REGISTRATION_KEY, FEEDBACK_KEY];

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string';
const id = value => (text(value) && value.trim().length > 0 && value.length <= 200) || Number.isSafeInteger(value);
const amount = value => value === null || (Number.isFinite(value) && value >= 0);
const timestamp = value => value === null || (Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000);
const canonicalTime = value => text(value) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const day = value => value === '' || (text(value) && canonicalTime(value + 'T00:00:00.000Z'));
const hash = value => text(value) && /^sha256:[0-9a-f]{64}$/.test(value);
const boolean = value => typeof value === 'boolean';
const scalar = value => value === null || text(value) || boolean(value) || Number.isFinite(value);

function fields(value, schema, area, strict = true, required = []) {
  if (!object(value) || required.some(key => !Object.hasOwn(value, key)) ||
      (strict && Object.keys(value).some(key => !Object.hasOwn(schema, key)))) {
    throw Error(`${area}的字段不完整或包含不支持的字段。`);
  }
  return Object.fromEntries(Object.entries(schema).filter(([key]) => Object.hasOwn(value, key) && value[key] !== undefined)
    .map(([key, valid]) => {
      if (!valid(value[key])) throw Error(`${area}的数据格式不正确。`);
      return [key, value[key]];
    }));
}

const turnFields = {role: value => value === 'user' || value === 'assistant', text, ts: timestamp};
const versionFields = {
  status: text, contextId: value => value === null || text(value), prompt: value => value === null || text(value),
  outputFormat: value => value === null || text(value),
  taskPolicyVersion: amount, judgmentPolicyVersion: amount, groundingPolicyVersion: amount,
};
const historyFields = {
  id, ts: timestamp, type: text, readingMode: text, question: text, text, turns: Array.isArray,
  cast: value => value === null || object(value), firstReading: value => value === null || object(value),
  costYuan: amount, totalTokens: amount, externalOnly: boolean, isPeak: boolean,
  roleLabel: text, styleLabel: text, roleCustomText: text, styleCustomText: text,
  provider: value => value === 'compatible',
};
const castFields = {
  ...Object.fromEntries(SNAPSHOT_CAST_FIELDS.map(key => [
    key, value => value === null || (key.startsWith('castAnchor') ? Number.isSafeInteger(value) : text(value)),
  ])),
  lines: value => Array.isArray(value) && value.length <= 6,
};
const lineFields = Object.fromEntries(SNAPSHOT_LINE_FIELDS.map(key => [key, scalar]));
const wireCastFields = {...castFields, castId: text, createdAt: value => value === null || canonicalTime(value)};

function plate(value, strict, signed = false) {
  const area = '卦盘';
  const result = fields(value, signed ? castFields : wireCastFields, area, strict);
  if (result.lines) result.lines = result.lines.map(line => fields(line, lineFields, area, strict));
  if (signed && result.lines?.length !== 6) throw Error('首次回答的卦盘快照缺少六爻。');
  return result;
}

function historyRecord(record, strict) {
  const result = fields(record, historyFields, '问卦历史', strict, ['id']);
  if (result.turns) result.turns = result.turns.map(turn => fields(turn, turnFields, '问卦对话', strict, ['role', 'text']));
  if (result.question === undefined && !result.turns?.[0]?.text) throw Error('问卦历史缺少问题或对话。');
  if (result.firstReading) result.firstReading = fields(result.firstReading, versionFields, '首次解读标记', strict);
  if (result.cast) {
    if (strict) result.cast = plate(result.cast, true);
    else {
      const raw = result.cast, canonical = raw.canonical ?? raw;
      let legacy = raw;
      try { if (isCanonicalCast(canonical)) legacy = toLegacyCast(canonical); }
      catch { /* An older incomplete plate can still have readable legacy fields. */ }
      result.cast = plate(legacy, false);
      if (legacy !== raw && text(canonical.meta.cast_id)) result.cast.castId = canonical.meta.cast_id;
      if (legacy !== raw && (canonical.meta.created_at === null || canonicalTime(canonical.meta.created_at))) {
        result.cast.createdAt = canonical.meta.created_at;
      }
    }
  }
  return result;
}

function restoreHistoryRecord(record) {
  if (!record.cast) return record;
  const {castId, createdAt, ...legacy} = record.cast;
  let cast = legacy;
  try {
    cast = migrateCastSnapshot(legacy, {castId, createdAt: createdAt === undefined ? record.ts : createdAt, question: record.question});
  } catch { /* Preserve the available fields of incomplete legacy plates. */ }
  return {...record, cast};
}

function snapshotFields(value) {
  const schema = {historyId: text, readingAt: timestamp, question: text, answer: text, cast: v => v === null || object(v)};
  fields(value, schema, '首次回答快照', true, Object.keys(schema));
  if (value.cast !== null) plate(value.cast, true, true);
}

async function feedbackEntry(row) {
  const schema = {
    version: v => v === VERSION, kind: v => v === 'retrospective_user_feedback', warning: text,
    snapshotHash: hash, snapshot: object, feedback: object,
  };
  fields(row, schema, '事后反馈', true, ['version', 'kind', 'snapshotHash', 'snapshot', 'feedback']);
  snapshotFields(row.snapshot);
  const outcomeFields = {
    outcome: v => text(v) && Object.hasOwn(OUTCOMES, v), note: v => text(v) && v.length <= 2000,
    observedOn: day, createdAt: canonicalTime, updatedAt: canonicalTime,
  };
  const result = fields(row.feedback, outcomeFields, '事后反馈', true, Object.keys(outcomeFields));
  if (!id(row.snapshot.historyId) || await hashOutput(row.snapshot) !== row.snapshotHash) {
    throw Error('事后反馈的首次回答快照无法核对。');
  }
  const entry = {historyId: row.snapshot.historyId, snapshot: row.snapshot, snapshotHash: row.snapshotHash, kind: row.kind, ...result};
  const snapshot = feedbackExport(entry).snapshot;
  if (await hashOutput(snapshot) !== row.snapshotHash) throw Error('事后反馈的卦盘快照无法核对。');
  return {...entry, snapshot};
}

function verifyUnique(records, key, area) {
  if (new Set(records.map(record => String(record[key]))).size !== records.length) {
    throw Error(`${area}含重复编号。`);
  }
}

async function backupData(file) {
  const schema = {kind: v => v === KIND, version: v => v === VERSION, exportedAt: canonicalTime, data: object};
  fields(file, schema, '卦簿备份', true, Object.keys(schema));
  const collections = {history: Array.isArray, registrations: Array.isArray, feedback: Array.isArray};
  const {history, registrations, feedback} = fields(file.data, collections, '备份内容', true, Object.keys(collections));
  for (const item of registrations) {
    const schema = {version: v => v === VERSION, kind: v => v === 'local_judgment_registration', warning: text, registration: object, observations: Array.isArray};
    fields(item, schema, '判断登记', true, ['version', 'kind', 'registration', 'observations']);
    snapshotFields(item.registration.snapshot);
    if (item.observations.some(row => !text(row?.outcome))) throw Error('判断登记的结果类型不正确。');
  }
  const savedHistory = history.map(record => historyRecord(record, true));
  verifyUnique(savedHistory, 'id', '问卦历史');
  const savedFeedback = await Promise.all(feedback.map(feedbackEntry));
  verifyUnique(savedFeedback, 'historyId', '事后反馈');
  const savedRegistrations = registrations.length ? await parseRegistrationBackup(JSON.stringify({version: VERSION, registrations})) : [];
  return {history: savedHistory, registrations: savedRegistrations, feedback: savedFeedback};
}

export async function parseJournalBackup(raw) {
  if (!text(raw) || new TextEncoder().encode(raw).length > MAX_JOURNAL_BACKUP_BYTES) {
    throw Error('备份文件不能超过 8 MB。');
  }
  let file;
  try { file = JSON.parse(raw); }
  catch { throw Error('无法读取这个 JSON 文件，请重新选择完整的备份。'); }
  if (file?.kind !== KIND) {
    if (file?.version === VERSION && (file.kind === 'local_judgment_registration' ||
        (file.kind === undefined && Array.isArray(file.registrations) && file.registrations.length))) return null;
    throw Error('这不是一念六爻的卦簿备份。');
  }
  if (file.version !== VERSION) throw Error('暂不支持此卦簿备份版本。');
  return backupData(file);
}

async function readJournal() {
  try {
    const before = new Map(journalKeys.map(key => [key, localStorage.getItem(key)]));
    const rawHistory = JSON.parse(before.get(LS_KEY_HISTORY) ?? '[]');
    const registrations = loadRegistrations(), feedback = loadFeedback();
    if (!Array.isArray(rawHistory) || rawHistory.some(record => !object(record) || (record.id != null && !id(record.id))) ||
        !registrations.writable || !feedback.writable) throw Error();
    // Old flat records can predate IDs. Use the same stable ID on each export without writing during preview.
    const legacyOccurrences = new Map(), history = [];
    for (const record of rawHistory) {
      if (record.id != null) { history.push(record); continue; }
      const digest = await hashOutput([record.ts ?? null, record.type ?? null, record.question ?? '', record.text ?? '', record.turns ?? null]);
      const occurrence = (legacyOccurrences.get(digest) ?? 0) + 1;
      legacyOccurrences.set(digest, occurrence);
      history.push({...record, id: `legacy-${digest.slice(7)}-${occurrence}`});
    }
    verifyUnique(history, 'id', '本机历史');
    verifyUnique(feedback.entries, 'historyId', '本机事后反馈');
    return {before, history, registrations: registrations.entries, feedback: feedback.entries};
  } catch { throw Error('本机卦簿数据无法完整读取，请保留原数据。'); }
}

export async function exportJournalBackup(now = new Date()) {
  const local = await readJournal();
  if (!local.history.length && !local.registrations.length && !local.feedback.length) return null;
  const data = {
    history: local.history.map(record => historyRecord(record, false)),
    registrations: local.registrations.map(registrationExport),
    feedback: local.feedback.map(feedbackExport),
  };
  const raw = JSON.stringify({kind: KIND, version: VERSION, exportedAt: now.toISOString(), data});
  await parseJournalBackup(raw);
  return raw;
}

function mergeHistory(local, incoming) {
  const localIds = new Set(local.map(record => String(record.id)));
  const candidates = incoming.filter(record => !localIds.has(String(record.id)));
  const byTime = (a, b) => (a.record.ts ?? -1) - (b.record.ts ?? -1) || Number(a.local) - Number(b.local);
  const sorted = local.map(record => ({record, local: true}))
    .concat(candidates.map(record => ({record, local: false}))).sort(byTime);
  const kept = sorted.slice(-HISTORY_MAX);
  const added = kept.filter(row => !row.local).length;
  const localDropped = local.length - (kept.length - added);
  return {
    entries: added || localDropped ? kept.map(row => row.local ? row.record : restoreHistoryRecord(row.record)) : local,
    added, localDropped, incomingDropped: candidates.length - added, duplicates: incoming.length - candidates.length,
  };
}

export async function previewJournalImport(incoming) {
  const local = await readJournal();
  if (!(await Promise.all(local.registrations.map(verifyRegistration))).every(Boolean)) {
    throw Error('本机判断登记无法核对，已保留原数据。');
  }
  const history = mergeHistory(local.history, incoming.history);
  // Check even rows trimmed by the history limit. Only genuinely orphaned snapshots lack a reference.
  const references = new Map(incoming.history.map(record => [String(record.id), record]));
  for (const record of local.history) references.set(String(record.id), record);
  const hashes = new Map();
  async function matchesHistory(entry) {
    const record = references.get(entry.historyId);
    if (!record) return true;
    if (!hashes.has(entry.historyId)) hashes.set(entry.historyId, await hashOutput(feedbackSnapshot(record)));
    return hashes.get(entry.historyId) === entry.snapshotHash;
  }
  const eligible = [];
  for (const entry of incoming.registrations) if (await matchesHistory(entry)) eligible.push(entry);
  const registrations = mergeRegistrationBackup(local.registrations, eligible, {skipConflicts: true});
  const previousFeedback = new Map(local.feedback.map(entry => [entry.historyId, entry]));
  const addedFeedback = [];
  let feedbackConflicts = 0, feedbackDuplicates = 0;
  for (const entry of incoming.feedback) {
    const previous = previousFeedback.get(entry.historyId);
    if ((previous && previous.snapshotHash !== entry.snapshotHash) || !await matchesHistory(entry)) feedbackConflicts++;
    else if (previous) feedbackDuplicates++;
    else addedFeedback.push(entry);
  }
  const {before} = local, writes = new Map();
  if (history.entries !== local.history) {
    // Seed an older browser's cumulative counter from its current history before restoring any other device's usage.
    const lifetime = localStorage.getItem(LS_KEY_LIFETIME_STATS);
    if (lifetime === null) {
      before.set(LS_KEY_LIFETIME_STATS, null);
      writes.set(LS_KEY_LIFETIME_STATS, JSON.stringify(summarizeHistoryUsage(local.history)));
    }
    writes.set(LS_KEY_HISTORY, JSON.stringify(history.entries));
  }
  if (registrations.added || registrations.appended) {
    writes.set(REGISTRATION_KEY, JSON.stringify({version: VERSION, entries: registrations.entries}));
  }
  if (addedFeedback.length) {
    writes.set(FEEDBACK_KEY, JSON.stringify({version: VERSION, entries: [...local.feedback, ...addedFeedback]}));
  }
  const summary = {
    history: history.added, historyDuplicates: history.duplicates, localDropped: history.localDropped, incomingDropped: history.incomingDropped,
    registrations: registrations.added, observations: registrations.appended + registrations.restoredObservations,
    registrationDuplicates: registrations.duplicates,
    feedback: addedFeedback.length, feedbackDuplicates,
    conflicts: incoming.registrations.length - eligible.length + registrations.conflicts + feedbackConflicts,
  };
  return {summary, before, writes};
}

export function commitJournalImport({before, writes}) {
  if ([...before].some(([key, raw]) => localStorage.getItem(key) !== raw)) return false;
  const saved = [];
  // Free space first if replacing older history makes its storage smaller.
  const delta = ([key, raw]) => raw.length - (before.get(key)?.length ?? 0);
  try {
    for (const [key, raw] of [...writes].sort((a, b) => delta(a) - delta(b))) {
      localStorage.setItem(key, raw);
      saved.push(key);
    }
  } catch {
    let restored = true;
    for (const key of saved.reverse()) {
      try {
        const raw = before.get(key);
        if (raw === null) localStorage.removeItem(key);
        else localStorage.setItem(key, raw);
      } catch { restored = false; }
    }
    throw Error(restored ? '本机存储空间不足或暂不可用，原记录已保留。' : '浏览器阻止了写入和回退，请先保留备份文件并检查本机记录。');
  }
  return true;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  if (!text(value)) throw Error('加密备份格式无效。');
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function canUseBackupEncryption() {
  return Boolean(globalThis.crypto?.subtle && typeof globalThis.crypto.getRandomValues === 'function');
}

function ensureBackupEncryption() {
  if (!canUseBackupEncryption()) {
    throw Error('当前非安全连接（如局域网 HTTP）无法启用浏览器本地加解密，请改用 HTTPS 或 localhost 访问，或留空口令使用明文备份。');
  }
}

async function deriveBackupKey(passphrase, salt, iterations, usages) {
  ensureBackupEncryption();
  const subtle = globalThis.crypto.subtle;
  const material = await subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  );
}

export function isEncryptedJournalBackup(raw) {
  if (!text(raw) || new TextEncoder().encode(raw).length > MAX_JOURNAL_BACKUP_BYTES * 2) return false;
  try {
    const file = JSON.parse(raw);
    return file?.kind === ENCRYPTED_KIND && file?.version === VERSION;
  } catch { return false; }
}

export async function exportEncryptedJournalBackup(passphrase, now = new Date()) {
  ensureBackupEncryption();
  if (!text(passphrase) || passphrase.length < 8) throw Error('加密口令至少需要 8 个字符。');
  const plain = await exportJournalBackup(now);
  if (!plain) return null;
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(passphrase, salt, PBKDF2_ITERATIONS, ['encrypt']);
  const encrypted = new Uint8Array(await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: ENCRYPTED_AAD },
    key,
    new TextEncoder().encode(plain),
  ));
  return JSON.stringify({
    kind: ENCRYPTED_KIND,
    version: VERSION,
    exportedAt: now.toISOString(),
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS, salt: bytesToBase64(salt) },
    cipher: { name: 'AES-GCM', iv: bytesToBase64(iv), ciphertext: bytesToBase64(encrypted) },
  });
}

export async function decryptJournalBackup(raw, passphrase) {
  if (!text(passphrase)) throw Error('请输入备份口令。');
  if (!text(raw) || new TextEncoder().encode(raw).length > MAX_JOURNAL_BACKUP_BYTES * 2) {
    throw Error('加密备份文件过大或格式无效。');
  }
  let file;
  try { file = JSON.parse(raw); }
  catch { throw Error('无法读取这个 JSON 文件，请重新选择完整的备份。'); }
  if (file?.kind !== ENCRYPTED_KIND || file?.version !== VERSION) {
    throw Error('这不是一念六爻的加密卦簿备份。');
  }
  const kdf = file.kdf, cipher = file.cipher;
  if (!object(kdf) || kdf.name !== 'PBKDF2' || kdf.hash !== 'SHA-256' ||
      !Number.isSafeInteger(kdf.iterations) || kdf.iterations < 100_000 || kdf.iterations > 600_000 ||
      !object(cipher) || cipher.name !== 'AES-GCM') {
    throw Error('加密备份参数不受支持或已损坏。');
  }
  ensureBackupEncryption();
  let plain;
  try {
    const salt = base64ToBytes(kdf.salt);
    const iv = base64ToBytes(cipher.iv);
    const ciphertext = base64ToBytes(cipher.ciphertext);
    const key = await deriveBackupKey(passphrase, salt, kdf.iterations, ['decrypt']);
    const decrypted = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: ENCRYPTED_AAD },
      key,
      ciphertext,
    );
    plain = new TextDecoder('utf-8', { fatal: true }).decode(decrypted);
  } catch {
    throw Error('备份口令不正确，或加密文件已损坏。');
  }
  return parseJournalBackup(plain);
}
