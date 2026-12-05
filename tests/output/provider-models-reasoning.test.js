// @vitest-environment node
import { afterEach, expect, test, vi } from 'vitest';
import { activeProvider, probeProviderModels } from '../../src/ai/provider.js';
import { saveProviderSettings } from '../../src/storage/settings.js';
import { callDeepSeekRaw } from '../../src/ai/client.js';

function storage() {
  const data = new Map();
  vi.stubGlobal('localStorage', {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: k => data.delete(k),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test('probeProviderModels deduplicates up to 200 model IDs and reports match status', async () => {
  storage();
  saveProviderSettings('openrouter', {
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'deepseek/deepseek-r1',
    key: 'MOCK_KEY',
  });
  const fetch = vi.fn(async () => Response.json({
    data: [
      { id: 'openai/gpt-4o' },
      { id: 'deepseek/deepseek-r1' },
      { id: 'deepseek/deepseek-r1' },
      { id: '' },
    ],
  }));
  vi.stubGlobal('fetch', fetch);
  const result = await probeProviderModels(activeProvider());
  expect(result).toEqual({
    found: true,
    models: ['openai/gpt-4o', 'deepseek/deepseek-r1'],
  });
});

test('compatible provider SSE forwards delta.reasoning to onReasoning callback without altering request body', async () => {
  storage();
  saveProviderSettings('openrouter', {
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'deepseek/deepseek-r1',
    key: 'MOCK_KEY',
  });
  const sse = [
    `data: ${JSON.stringify({ choices: [{ delta: { reasoning: '先看世应生克，' } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { reasoning: '再看动爻。', content: '结论：可试。' }, finish_reason: 'stop' }] })}\n\n`,
    'data: [DONE]\n\n',
  ].join('');
  const fetch = vi.fn(async () => new Response(sse));
  vi.stubGlobal('fetch', fetch);

  const reasoningChunks = [];
  const result = await callDeepSeekRaw(
    [{ role: 'user', content: '测试' }],
    undefined,
    undefined,
    undefined,
    { onReasoning: (delta, full) => reasoningChunks.push([delta, full]) },
  );
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    model: 'deepseek/deepseek-r1',
    messages: [{ role: 'user', content: '测试' }],
    stream: true,
  });
  expect(reasoningChunks).toEqual([
    ['先看世应生克，', '先看世应生克，'],
    ['再看动爻。', '先看世应生克，再看动爻。'],
  ]);
  expect(result.text).toBe('结论：可试。');
});
