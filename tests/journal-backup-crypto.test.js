// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  canUseBackupEncryption,
  decryptJournalBackup,
  exportEncryptedJournalBackup,
  isEncryptedJournalBackup,
} from '../src/storage/journal-backup.js';
import { LS_KEY_HISTORY } from '../src/storage/history.js';

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(LS_KEY_HISTORY, JSON.stringify([
    {
      id: 'crypto-test-1',
      ts: Date.parse('2026-10-10T08:00:00.000Z'),
      type: 'structured',
      readingMode: 'structured',
      question: '加密备份测试问题',
      turns: [
        { role: 'user', text: '加密备份测试问题', ts: Date.parse('2026-10-10T08:00:00.000Z') },
        { role: 'assistant', text: '测试回答正文', ts: Date.parse('2026-10-10T08:00:05.000Z') },
      ],
    },
  ]));
});

test('encrypted journal backup roundtrips with valid passphrase and rejects short/wrong passphrases or tampering', async () => {
  await expect(exportEncryptedJournalBackup('short')).rejects.toThrow(/至少需要 8 个字符/);

  const encryptedRaw = await exportEncryptedJournalBackup('my-strong-passphrase-123');
  expect(encryptedRaw).toBeTruthy();
  expect(encryptedRaw).not.toContain('加密备份测试问题');
  expect(isEncryptedJournalBackup(encryptedRaw)).toBe(true);
  expect(isEncryptedJournalBackup('{"kind":"liuyao_journal_backup"}')).toBe(false);

  const parsed = await decryptJournalBackup(encryptedRaw, 'my-strong-passphrase-123');
  expect(parsed.history).toHaveLength(1);
  expect(parsed.history[0].question).toBe('加密备份测试问题');

  await expect(decryptJournalBackup(encryptedRaw, 'wrong-passphrase-123')).rejects.toThrow(/口令不正确/);

  const tampered = JSON.parse(encryptedRaw);
  tampered.cipher.ciphertext = 'A' + tampered.cipher.ciphertext.slice(1);
  await expect(decryptJournalBackup(JSON.stringify(tampered), 'my-strong-passphrase-123')).rejects.toThrow(/口令不正确/);

  const outOfRangeKdf = JSON.parse(encryptedRaw);
  outOfRangeKdf.kdf.iterations = 1000;
  await expect(decryptJournalBackup(JSON.stringify(outOfRangeKdf), 'my-strong-passphrase-123')).rejects.toThrow(/不受支持/);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('gracefully reports non-secure context when crypto.subtle is unavailable', async () => {
  const encryptedRaw = await exportEncryptedJournalBackup('my-strong-passphrase-123');
  vi.stubGlobal('crypto', {});
  expect(canUseBackupEncryption()).toBe(false);
  await expect(exportEncryptedJournalBackup('my-strong-passphrase-123')).rejects.toThrow(/非安全连接.*HTTPS/);
  await expect(decryptJournalBackup(encryptedRaw, 'my-strong-passphrase-123')).rejects.toThrow(/非安全连接.*HTTPS/);
});
