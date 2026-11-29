// @vitest-environment node
import { afterEach, expect, test, vi } from 'vitest';
import fs from 'node:fs';
import { activeProvider, providerEndpoints, testProviderConnection } from '../../src/ai/provider.js';
import { loadApiKey, saveProviderSettings } from '../../src/storage/settings.js';
import { callDeepSeekRaw, resultUsageText } from '../../src/ai/client.js';
import { callReading } from '../../src/ai/output/client.js';
import { appendReadingTurn, createReadingSession, prepareSelectedReadingTurn, restoreReadingSession, serializeReadingSession } from '../../src/ai/output/session.js';

const canonical = JSON.parse(fs.readFileSync(new URL('../../experiments/phase7/fixtures/compat-1.json', import.meta.url)));
const profile = { baseUrl: 'https://test.example/compatible-mode/v1/', model: 'mock-model', key: 'MOCK_COMPAT_KEY' };
function storage() {
  const data = new Map([['liuyao_deepseek_api_key', 'MOCK_DEEPSEEK_KEY'], ['liuyao_deepseek_model', 'deepseek-v4-pro']]);
  vi.stubGlobal('localStorage', {
    getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k),
  });
  return data;
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

test('default and switching back read the old DeepSeek key and model in place', () => {
  const data = storage();
  expect(activeProvider()).toMatchObject({ id: 'deepseek', model: 'deepseek-v4-pro', key: 'MOCK_DEEPSEEK_KEY' });
  expect(data.has('liuyao_ai_provider_v1')).toBe(false);
  saveProviderSettings('custom', profile);
  expect(activeProvider()).toMatchObject({ id: 'custom', model: 'mock-model', key: 'MOCK_COMPAT_KEY' });
  expect(loadApiKey()).toBe('MOCK_DEEPSEEK_KEY');
  saveProviderSettings('deepseek');
  expect(activeProvider().model).toBe('deepseek-v4-pro');
  data.set('liuyao_ai_provider_v1', '{invalid');
  expect(activeProvider().id).toBe('deepseek');
});

test.each([
  ['https://example.test/', 'https://example.test/v1'],
  ['https://example.test/v1/', 'https://example.test/v1'],
  ['https://example.test/chat/completions', 'https://example.test'],
  ['https://example.test/compatible-mode/v1/chat/completions/', 'https://example.test/compatible-mode/v1'],
  ['https://openrouter.ai', 'https://openrouter.ai/api/v1'],
  ['http://127.0.0.1:11434', 'http://127.0.0.1:11434/v1'],
])('uses the same API prefix for chat and models from %s', (input, base) => {
  expect(providerEndpoints(input)).toMatchObject({ chat: base + '/chat/completions', models: base + '/models' });
});

test('rejects insecure remote endpoints and credentials in the URL, and probes only the model directory', async () => {
  expect(() => providerEndpoints('http://example.test/v1')).toThrow();
  expect(() => providerEndpoints('https://user:password@example.test/v1')).toThrow();
  expect(() => providerEndpoints('https://example.test/v1?key=token')).toThrow();
  storage(); saveProviderSettings('custom', profile);
  const fetch = vi.fn(async () => Response.json({ data: [{ id: profile.model }] }));
  vi.stubGlobal('fetch', fetch);
  await expect(testProviderConnection(activeProvider(), undefined)).resolves.toBe(true);
  expect(fetch).toHaveBeenCalledExactlyOnceWith('https://test.example/compatible-mode/v1/models',
    { method: 'GET', signal: undefined, redirect: 'error', headers: { Authorization: 'Bearer MOCK_COMPAT_KEY' } });
});

const stream = (content, { done = true, finish = 'stop', usage } = {}) =>
  new Response(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish }], usage })}\n\n${done ? 'data: [DONE]\n\n' : ''}`);

test('ordinary compatible reply without usage preserves unknown tokens and never prices it', async () => {
  storage(); saveProviderSettings('custom', profile);
  const fetch = vi.fn(async () => stream('示例回答'));
  vi.stubGlobal('fetch', fetch);
  const messages = [{ role: 'user', content: '测试' }];
  const result = await callDeepSeekRaw(messages);
  const [url, request] = fetch.mock.calls[0];
  expect(url).toBe('https://test.example/compatible-mode/v1/chat/completions');
  expect(request.headers.Authorization).toBe('Bearer MOCK_COMPAT_KEY');
  expect(JSON.parse(request.body)).toEqual({ messages, model: profile.model, stream: true });
  expect(result).toMatchObject({ totalTokens: null, costYuan: null, provider: 'compatible' });
  expect(resultUsageText(result)).toContain('未返回用量');
  expect(resultUsageText(result)).not.toContain('¥');
});

test('structured compatible SSE unwraps one complete JSON without changing validation, history or raw text', async () => {
  storage(); saveProviderSettings('custom', profile); vi.stubEnv('VITE_READING_STRICT_TRANSPORT', '1');
  const session = createReadingSession(canonical);
  const prepared = await prepareSelectedReadingTurn(session, '怎么看这个计划？', { judgmentPolicyVersion: 7 });
  const valid = {
    schema_version: 'structured-selection-2', context_id: prepared.context.context_id,
    answer: '建议先把这个计划拆成小步骤。', direction: 'unclear',
    main_choice: { basis_id: 'none', reason: '先整理实际条件。' },
    factors: [], background_usage: [], timing_candidates: [], uncertainties: ['实际投入尚待确认。'],
  };
  const raw = '<think>临时草稿</think>\n所需 JSON 如下：\n```json\n' + JSON.stringify(valid) + '\n```\n以上。';
  const fetch = vi.fn(async () => stream(raw, { usage: { total_tokens: 18 } }));
  vi.stubGlobal('fetch', fetch);
  const response = await callReading(prepared);
  const [, options] = fetch.mock.calls[0];
  expect(JSON.parse(options.body)).toEqual({ model: profile.model, messages: prepared.messages, stream: true });
  expect(response.usage).toMatchObject({ total: 18, cost: null, provider: 'compatible' });
  expect(response.completed).toBe(true);
  const append = (target, api) => appendReadingTurn(target, prepared, api.raw, api.completed, 'api', api.usage, { completion: api.completion });
  const turn = append(session, response);
  expect(turn.result.status).toBe('validated');
  expect(turn.raw).toBe(raw);
  const restored = await restoreReadingSession(serializeReadingSession(session));
  expect(restored.session.turns[0]).toMatchObject({ raw, usage: response.usage, result: { status: 'validated' } });
  fetch.mockImplementationOnce(async () => stream(raw, { done: false }));
  expect(append(createReadingSession(canonical), await callReading(prepared)).result.status).toBe('fallback');
  fetch.mockImplementationOnce(async () => stream(raw, { finish: 'length' }));
  expect(append(createReadingSession(canonical), await callReading(prepared)).result.status).toBe('fallback');
  const invalid = raw.replace(prepared.context.context_id, 'sha256:other');
  fetch.mockImplementationOnce(async () => stream(invalid));
  const rejected = append(createReadingSession(canonical), await callReading(prepared));
  expect(rejected.result.status).toBe('fallback');
  expect(rejected.result.issues[0].path).toBe('$.context_id');
  expect(rejected.raw).toBe(invalid);
});
