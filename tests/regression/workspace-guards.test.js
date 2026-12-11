import { beforeAll, afterAll, beforeEach, test, expect, vi } from 'vitest';
import fs from 'node:fs';

vi.mock('../../src/ui/helpers.js', async importOriginal => ({
  ...await importOriginal(),
  replayFadeIn: vi.fn(),
}));

let castStore, renderPlate, lineFromSum, castQuota, logCastEvent, checkCastQuota, LS_KEY_CAST_LOG;

beforeAll(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-01T10:00:00+08:00'));
  document.documentElement.innerHTML = fs.readFileSync('index.html', 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  localStorage.setItem('liuyao_onboarded', '1');
  window.scrollTo = () => {};
  HTMLElement.prototype.scrollIntoView = () => {};
  await import('../../src/main.js');
  ({ castStore } = await import('../../src/app/cast-store.js'));
  ({ renderPlate } = await import('../../src/ui/casting-view.js'));
  ({ lineFromSum } = await import('../../src/core/physics.js'));
  ({ castQuota, logCastEvent, LS_KEY_CAST_LOG } = await import('../../src/storage/cast-log.js'));
  ({ checkCastQuota } = await import('../../src/app/question.js'));
});

afterAll(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('liuyao_onboarded', '1');
});

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}

test('returning before 30 minutes keeps active cast and question; 30 minutes away resets workspace while preserving history, key, and quota', () => {
  const savedHistory = JSON.stringify([{ id: 'h-1', question: '已保存问题', text: '已保存回答', ts: 1700000000000 }]);
  const savedLog = JSON.stringify([Date.now() - 5000]);
  localStorage.setItem('liuyao_interpret_history', savedHistory);
  localStorage.setItem('liuyao_deepseek_api_key', 'SYNTHETIC_LOCAL_KEY');
  localStorage.setItem(LS_KEY_CAST_LOG, savedLog);

  const qInput = document.getElementById('questionInput');
  qInput.value = '工作台草稿问题';
  qInput.dispatchEvent(new Event('input'));
  renderPlate([7, 8, 9, 7, 6, 8].map(lineFromSum), 'manual');

  expect(castStore.canonical).not.toBeNull();
  expect(document.querySelectorAll('#plateWrap table')).toHaveLength(1);
  expect(document.getElementById('workspaceResetNotice').hidden).toBe(true);

  // Brief away (29m 59s) preserves workspace
  setVisibility('hidden');
  vi.advanceTimersByTime(29 * 60 * 1000 + 59 * 1000);
  setVisibility('visible');

  expect(castStore.canonical).not.toBeNull();
  expect(document.querySelectorAll('#plateWrap table')).toHaveLength(1);
  expect(qInput.value).toBe('工作台草稿问题');
  expect(document.getElementById('workspaceResetNotice').hidden).toBe(true);

  // Away >= 30m resets active workspace but preserves saved localStorage data
  setVisibility('hidden');
  vi.advanceTimersByTime(30 * 60 * 1000);
  setVisibility('visible');

  expect(castStore.canonical).toBeNull();
  expect(document.querySelectorAll('#plateWrap table')).toHaveLength(0);
  expect(qInput.value).toBe('');
  const notice = document.getElementById('workspaceResetNotice');
  expect(notice.hidden).toBe(false);
  expect(notice.textContent).toBe('离开已满 30 分钟，已恢复空白工作台，卦簿记录仍保留。');
  expect(localStorage.getItem('liuyao_interpret_history')).toBe(savedHistory);
  expect(localStorage.getItem('liuyao_deepseek_api_key')).toBe('SYNTHETIC_LOCAL_KEY');
  expect(localStorage.getItem(LS_KEY_CAST_LOG)).toBe(savedLog);
});

test('10-minute sliding cast quota allows 3 casts, blocks the 4th, and reopens after 10 minutes', () => {
  expect(castQuota().remaining).toBe(3);
  logCastEvent();
  vi.advanceTimersByTime(1000);
  logCastEvent();
  vi.advanceTimersByTime(1000);
  logCastEvent();

  expect(castQuota().remaining).toBe(0);
  expect(checkCastQuota()).toBe(false);
  expect(document.getElementById('castBtn').querySelector('.cast-quota-badge').textContent).toBe('余 0/3');

  // Advance to 1ms before oldest expires (oldest was 2000ms ago, window is 600_000ms -> 597_999ms more)
  vi.advanceTimersByTime(10 * 60 * 1000 - 2001);
  expect(castQuota().remaining).toBe(0);

  // Advance 1ms so oldest slot expires
  vi.advanceTimersByTime(1);
  expect(castQuota().remaining).toBe(1);
  expect(checkCastQuota()).toBe(true);
});
