import { DEEPSEEK_BASE_URL } from './config.js';
import { loadApiKey, loadModelChoice, loadProviderSettings } from '../storage/settings.js';

export const PROVIDER_BASES = Object.freeze({
  deepseek: DEEPSEEK_BASE_URL,
  siliconflow: 'https://api.siliconflow.cn/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  custom: '',
});

export const COMPATIBLE_BILLING = '当前为自定义接口，费用以服务商账单为准';

const providerNames = { deepseek: 'DeepSeek', siliconflow: '硅基流动', openrouter: 'OpenRouter', custom: '自定义接口' };
export const providerDisplayName = provider => providerNames[provider.id];

export function providerEndpoints(input) {
  let url;
  try { url = new URL(input.trim()); } catch { throw Error('请输入完整的接口地址。'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw Error('远程接口须使用 HTTPS，地址中不能包含凭据、查询参数或片段。');
  }
  const path = url.pathname.replace(/\/+$/, '');
  const suffix = '/chat/completions';
  const rootPreset = Object.values(PROVIDER_BASES).find(base => base.startsWith(url.origin + '/'));
  const base = path.endsWith(suffix)
    ? url.origin + path.slice(0, -suffix.length)
    : path ? url.origin + path : rootPreset || url.origin + '/v1';
  return { base, chat: base + suffix, models: base + '/models', local };
}

export function resolveProvider(id, profile = {}) {
  if (id === 'deepseek') return { id, key: loadApiKey(), model: loadModelChoice(),
    chat: DEEPSEEK_BASE_URL + '/chat/completions', models: DEEPSEEK_BASE_URL + '/models', local: false };
  const routes = providerEndpoints(profile.baseUrl || PROVIDER_BASES[id]);
  return { id, model: profile.model?.trim() || '', key: profile.key?.trim() || '', ...routes };
}

export function activeProvider() {
  const settings = loadProviderSettings();
  try { return resolveProvider(settings.active, settings.profiles[settings.active]); }
  catch { return resolveProvider('deepseek'); }
}

export const providerReady = provider => !!provider.model && (!!provider.key || provider.local);
export const providerIdentity = provider => JSON.stringify([provider.id, provider.chat, provider.model]);
export const apiRequestHeaders = provider => ({
  'Content-Type': 'application/json',
  ...(provider.key ? { Authorization: 'Bearer ' + provider.key } : {}),
});

export async function probeProviderModels(provider, signal) {
  if (!providerReady(provider)) throw Error('请填写模型 ID 和接口所需的 Key。');
  let response;
  try {
    response = await fetch(provider.models, {
      method: 'GET', signal, redirect: 'error',
      headers: provider.key ? { Authorization: 'Bearer ' + provider.key } : {},
    });
  } catch {
    throw Error(signal?.aborted ? '连接检测已停止或超时。' : '无法连接，请检查地址、网络和浏览器跨域（CORS）权限。');
  }
  if (response.status === 404) throw Error('接口未提供模型列表，无法通过此按钮检测。');
  if (!response.ok) throw Error(`模型列表请求失败（${response.status}），请检查地址与 Key 权限。`);
  let result;
  try { result = await response.json(); }
  catch { throw Error(signal?.aborted ? '连接检测已停止或超时。' : '接口未返回有效的模型列表。'); }
  if (!Array.isArray(result?.data)) throw Error('接口未返回有效的模型列表。');
  const models = [];
  const seen = new Set();
  for (const entry of result.data) {
    const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
    if (id && !seen.has(id)) {
      seen.add(id);
      models.push(id);
      if (models.length >= 200) break;
    }
  }
  return { found: models.includes(provider.model), models };
}

export async function testProviderConnection(provider, signal) {
  const { found } = await probeProviderModels(provider, signal);
  return found;
}
