import { parseOutputSse } from './sse.js';
import { parseOutputAnswer } from './parse.js';
import { activeProvider, apiRequestHeaders, providerReady } from '../provider.js';
import { effectivePriceTable, isBeijingPeakHour } from '../preferences.js';
import { addLifetimeUsage } from '../../storage/history.js';
import {completionFromStream} from './completion.js';
import {strictReadingRequest,receiveStrictReading} from './strict-transport.js';

export function readingRequestBody(prepared, model = 'deepseek-flash') {
  return { model, messages: prepared.messages, thinking: { type: 'disabled' }, max_tokens: 8192,
    response_format: { type: 'json_object' }, stream: true, stream_options: { include_usage: true } };
}
const strictCandidate=()=>import.meta.env?.VITE_READING_STRICT_TRANSPORT==='1';
export async function callReading(prepared, signal, {provider=activeProvider(), transport=provider.id==='deepseek'&&strictCandidate()&&[6,7].includes(prepared.context.conversation?.judgment_policy)?'strict_tool':'json_stream'}={}) {
  if(!['json_stream','strict_tool'].includes(transport))throw Error('解读接收方式不兼容');
  if(transport==='strict_tool'&&(provider.id!=='deepseek'||!strictCandidate()||![6,7].includes(prepared.context.conversation?.judgment_policy)))throw Error('严格解读尚未启用或会话版本不兼容。');
  const compatible = provider.id !== 'deepseek';
  if (!providerReady(provider)) throw Error('请先在设置中完成当前接口配置。');
  const start = Date.now(), peak = isBeijingPeakHour();
  const price = compatible ? null : { ...(peak ? effectivePriceTable().peak : effectivePriceTable().offpeak) };
  let parsed;
  const strict=transport==='strict_tool';
  const request = strict ? strictReadingRequest(prepared, provider.model) : {
    endpoint: provider.chat,
    body: compatible ? { model: provider.model, messages: prepared.messages, stream: true }
      : readingRequestBody(prepared, provider.model),
  };
  try {
    const response = await fetch(request.endpoint, {
      method: 'POST', redirect: 'error', signal,
      headers: apiRequestHeaders(provider),
      body: JSON.stringify(request.body),
    });
    if (!response.ok && compatible) throw Error(`兼容接口请求失败（${response.status}），请检查地址、模型与 Key 权限。`);
    if (!response.ok) throw Error(response.status === 401 ? 'DeepSeek Key 无效，请检查设置。' : `DeepSeek 请求失败（${response.status}），请检查余额或稍后重试。`);
    parsed = strict?await receiveStrictReading(response,prepared.context,signal):await parseOutputSse(response.body, prepared.context, { signal });
  } catch (error) {
    if (!signal?.aborted) {
      if (compatible && error instanceof TypeError) throw Error('无法连接当前接口，请检查地址、网络和跨域（CORS）权限。');
      throw error;
    }
    parsed = { result: parseOutputAnswer('', prepared.context), rawText: '', usage: null, finishReason: null, sawDone: false, error: 'aborted' };
  }
  const u = parsed.usage;
  const known = Number.isSafeInteger(u?.prompt_tokens) && u.prompt_tokens >= 0 && Number.isSafeInteger(u?.completion_tokens) && u.completion_tokens >= 0;
  const hit = known && Number.isSafeInteger(u.prompt_cache_hit_tokens) ? Math.min(u.prompt_tokens, Math.max(0, u.prompt_cache_hit_tokens)) : 0;
  const total = compatible && Number.isSafeInteger(u?.total_tokens) && u.total_tokens >= 0
    ? u.total_tokens : known ? u.prompt_tokens + u.completion_tokens : null;
  const cost = known && price ? (hit * price.hit + (u.prompt_tokens - hit) * price.miss + u.completion_tokens * price.output) / 1e6 : null;
  if (total !== null) addLifetimeUsage(cost, total);
  return { raw: parsed.rawText,
    completed: strict?!!parsed.completed:!parsed.error && parsed.sawDone && parsed.finishReason === 'stop',
    usage: { total, cost, ...(compatible ? { provider: 'compatible' } : {}), seconds: (Date.now() - start) / 1000 }, error: parsed.error,
    completion:parsed.completion??completionFromStream(parsed,signal) };
}
