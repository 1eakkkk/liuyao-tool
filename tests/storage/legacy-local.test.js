import { beforeEach, expect, test } from 'vitest';
import { PRICE_TABLES } from '../../src/ai/config.js';
import { currentEffortPreset, effectivePriceTable } from '../../src/ai/preferences.js';
import { castQuota } from '../../src/storage/cast-log.js';
import { addLifetimeUsage, HISTORY_MAX, loadLifetimeStats, saveHistory } from '../../src/storage/history.js';

beforeEach(() => localStorage.clear());

test('an overfull saved log reopens only when fewer than three valid casts remain', () => {
  const raw = '[404000,401000,403000,402000,400000,null,"405000",2000000]';
  localStorage.setItem('liuyao_cast_log', raw);
  expect(castQuota(1_000_000)).toEqual({ remaining: 0, retryAfterMs: 2_000 });
  expect(castQuota(1_001_999)).toEqual({ remaining: 0, retryAfterMs: 1 });
  expect(castQuota(1_002_000)).toEqual({ remaining: 1, retryAfterMs: 0 });
  expect(localStorage.getItem('liuyao_cast_log')).toBe(raw);
});

test('old usage seeds lifetime totals exactly once and survives journal trimming', () => {
  const paid = { question: '旧问题', text: '旧回答', costYuan: 0.25, totalTokens: 80 };
  const history = [paid, ...Array.from({ length: HISTORY_MAX - 1 }, (_, id) => ({ id, type: 'prompt' }))];
  localStorage.setItem('liuyao_interpret_history', JSON.stringify(history));
  expect(loadLifetimeStats()).toEqual({ cost: 0.25, tokens: 80 });
  addLifetimeUsage(0.5, 120);
  expect(saveHistory([...history, { costYuan: 0.5, totalTokens: 120 }])).toBe(true);
  expect(JSON.parse(localStorage.getItem('liuyao_interpret_history'))).not.toContainEqual(paid);
  expect(loadLifetimeStats()).toEqual({ cost: 0.75, tokens: 200 });
});

test('legacy effort and partial price overrides still apply to the selected model', () => {
  const raw = '{"offpeak":{"hit":0},"peak":{"output":7}}';
  localStorage.setItem('liuyao_reply_effort', 'high');
  localStorage.setItem('liuyao_deepseek_model', 'deepseek-v4-pro');
  localStorage.setItem('liuyao_price_override', raw);
  const base = PRICE_TABLES['deepseek-v4-pro'];
  expect(currentEffortPreset().reasoning_effort).toBe('high');
  expect(effectivePriceTable()).toEqual({
    offpeak: { ...base.offpeak, hit: 0 },
    peak: { ...base.peak, output: 7 },
  });
  expect(localStorage.getItem('liuyao_price_override')).toBe(raw);
});
