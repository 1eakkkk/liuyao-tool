import {
  MAX_JOURNAL_BACKUP_BYTES, canUseBackupEncryption, commitJournalImport, decryptJournalBackup,
  exportEncryptedJournalBackup, exportJournalBackup, isEncryptedJournalBackup, parseJournalBackup, previewJournalImport,
} from '../storage/journal-backup.js';
import { HISTORY_MAX } from '../storage/history.js';
import { downloadJson } from './helpers.js';

function backupFilename(date, encrypted = false) {
  const two = value => String(value).padStart(2, '0');
  const day = date.getFullYear() + two(date.getMonth() + 1) + two(date.getDate());
  return `liuyao-backup-${encrypted ? 'encrypted-' : ''}${day}-${two(date.getHours())}${two(date.getMinutes())}.json`;
}

export function bindJournalBackup(renderHistory) {
  const journal = document.getElementById('journalDialog');
  const exportButton = document.getElementById('exportJournalBackupBtn');
  const choose = document.getElementById('chooseJournalBackupBtn');
  const fileInput = document.getElementById('journalBackupFile');
  const fileName = document.getElementById('journalBackupFileName');
  const status = document.getElementById('journalBackupStatus');
  const preview = document.getElementById('journalBackupPreview');
  const counts = document.getElementById('journalBackupCounts');
  const limit = document.getElementById('journalBackupLimit');
  const confirm = document.getElementById('confirmJournalBackupBtn');
  const cancel = document.getElementById('cancelJournalBackupBtn');
  const legacy = document.getElementById('openLegacyRegistrationImportBtn');
  const cryptoFold = document.getElementById('journalBackupCrypto');
  const passphraseInput = document.getElementById('journalBackupPassphrase');
  const decryptButton = document.getElementById('decryptJournalBackupBtn');
  let selection = 0, pending = null, pendingEncryptedRaw = null;

  function report(message = '', error = false) {
    status.textContent = message;
    status.dataset.tone = error ? 'error' : '';
  }

  function reset({ keepPassphrase = false } = {}) {
    selection++;
    pending = null;
    pendingEncryptedRaw = null;
    fileInput.value = '';
    fileName.textContent = '';
    preview.hidden = legacy.hidden = true;
    if (decryptButton) decryptButton.hidden = true;
    if (!keepPassphrase && passphraseInput) passphraseInput.value = '';
    report();
  }

  function showPlan(data, plan, refreshed = false) {
    const s = plan.summary;
    const duplicates = s.historyDuplicates + s.registrationDuplicates + s.feedbackDuplicates;
    if (!plan.writes.size && !s.localDropped && !s.incomingDropped) {
      const skipped = duplicates ? `已存在 ${duplicates} 条。` : '';
      const conflicts = s.conflicts ? `有 ${s.conflicts} 条与本机原记录冲突，已跳过。` : '';
      report(`没有需要合并的记录。${skipped}${conflicts}`);
      return;
    }
    counts.replaceChildren(...[
      `历史新增 ${s.history} 条，重复跳过 ${s.historyDuplicates} 条`,
      `判断登记新增 ${s.registrations} 条，合并实际结果 ${s.observations} 条，重复 ${s.registrationDuplicates} 条`,
      `事后反馈新增 ${s.feedback} 条，重复 ${s.feedbackDuplicates} 条`,
      ...(s.conflicts ? [`与本机原记录冲突 ${s.conflicts} 条，将保留本机内容`] : []),
    ].map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    limit.hidden = !(s.localDropped || s.incomingDropped);
    limit.textContent = `历史只保留最新 ${HISTORY_MAX} 条。本机有 ${s.localDropped} 条将移出卦簿，文件中有 ${s.incomingDropped} 条较早记录不会导入。`;
    pending = {data, plan};
    preview.hidden = false;
    confirm.disabled = !plan.writes.size;
    report(refreshed ? '本机卦簿刚发生变化，已更新预览，请重新确认。' : '');
  }

  exportButton.addEventListener('click', async () => {
    exportButton.disabled = true;
    try {
      const now = new Date();
      const passphrase = passphraseInput?.value || '';
      const raw = passphrase ? await exportEncryptedJournalBackup(passphrase, now) : await exportJournalBackup(now);
      if (!raw) report('当前暂无可备份的记录。');
      else {
        downloadJson(raw, backupFilename(now, Boolean(passphrase)));
        report(passphrase ? '已生成口令加密的卦簿备份文件。' : '已生成卦簿备份文件。');
      }
    } catch (error) { report(error.message, true); }
    finally { exportButton.disabled = false; }
  });

  async function inspectBackupText(rawText, current) {
    if (isEncryptedJournalBackup(rawText)) {
      if (!canUseBackupEncryption()) {
        report('此备份已加密，但当前非安全连接（非 HTTPS / localhost）无法启用浏览器解密，请改用 HTTPS 或 localhost 打开本站后再恢复。', true);
        return;
      }
      const passphrase = passphraseInput?.value || '';
      if (!passphrase) {
        pendingEncryptedRaw = rawText;
        if (cryptoFold) cryptoFold.open = true;
        if (decryptButton) decryptButton.hidden = false;
        report('此备份已加密，请输入口令后点击「用口令解密并预览」。');
        passphraseInput?.focus({ preventScroll: true });
        return;
      }
      const data = await decryptJournalBackup(rawText, passphrase);
      if (current !== selection) return;
      pendingEncryptedRaw = null;
      if (decryptButton) decryptButton.hidden = true;
      const plan = await previewJournalImport(data);
      if (current === selection) showPlan(data, plan);
      return;
    }
    const data = await parseJournalBackup(rawText);
    if (current !== selection) return;
    if (!data) {
      legacy.hidden = false;
      report('这是旧版判断登记备份，请使用原有登记导入入口。');
      return;
    }
    const plan = await previewJournalImport(data);
    if (current === selection) showPlan(data, plan);
  }

  choose.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    reset({ keepPassphrase: true });
    const current = selection;
    fileName.textContent = file.name;
    report('正在读取备份…');
    try {
      if (file.size > MAX_JOURNAL_BACKUP_BYTES * 2) throw Error('备份文件不能超过 16 MB。');
      const rawText = await file.text();
      if (current !== selection) return;
      if (!isEncryptedJournalBackup(rawText) && new TextEncoder().encode(rawText).length > MAX_JOURNAL_BACKUP_BYTES) {
        throw Error('备份文件不能超过 8 MB。');
      }
      await inspectBackupText(rawText, current);
    } catch (error) { if (current === selection) report(error.message, true); }
  });

  decryptButton?.addEventListener('click', async () => {
    if (!pendingEncryptedRaw) return;
    const current = selection;
    decryptButton.disabled = true;
    report('正在解密备份…');
    try {
      await inspectBackupText(pendingEncryptedRaw, current);
    } catch (error) {
      if (current === selection) {
        report(error.message, true);
        passphraseInput?.focus({ preventScroll: true });
      }
    } finally {
      if (decryptButton.isConnected) decryptButton.disabled = false;
    }
  });

  cryptoFold?.addEventListener('toggle', () => {
    if (cryptoFold.open && !canUseBackupEncryption()) {
      report('当前非安全连接（非 HTTPS / localhost）不支持口令加密，请留空口令导出明文或改用 HTTPS / localhost 访问。', true);
    }
  });

  cancel.addEventListener('click', () => {
    reset();
    report('已取消恢复。');
    choose.focus();
  });

  confirm.addEventListener('click', async () => {
    const current = selection, {data, plan} = pending;
    pending = null;
    confirm.disabled = true;
    try {
      if (!commitJournalImport(plan)) {
        preview.hidden = true;
        const updated = await previewJournalImport(data);
        if (current === selection) showPlan(data, updated, true);
        return;
      }
      reset();
      renderHistory();
      const s = plan.summary;
      report(`已合并 ${s.history} 条历史、${s.registrations} 条判断登记、${s.observations} 条实际结果、${s.feedback} 条事后反馈。`);
      choose.focus({preventScroll: true});
    } catch (error) {
      if (current === selection) {
        preview.hidden = true;
        report(error.message, true);
        choose.focus();
      }
    }
  });

  legacy.addEventListener('click', () => {
    const library = document.getElementById('registrationLibrary');
    const instructions = library.querySelector('.registration-import');
    library.open = instructions.open = true;
    requestAnimationFrame(() => instructions.querySelector('summary').focus());
  });
  journal.addEventListener('journal:leave-backup', () => {
    reset();
    if (cryptoFold) cryptoFold.open = false;
  });
}
