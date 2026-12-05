import { maskApiKey } from './helpers.js';
import { interpretBtn, promptBtn, apiKeyInput, apiKeyStatus, priceHit, priceMiss, priceOutput } from './dom.js';
import { loadModelChoice, loadPriceOverride, loadProviderSettings, saveProviderSettings } from '../storage/settings.js';
import { PRICE_TABLES } from '../ai/config.js';
import { activeProvider, PROVIDER_BASES, probeProviderModels, providerDisplayName, providerEndpoints, providerReady, resolveProvider } from '../ai/provider.js';
import { isOffline, offlineMessage } from '../pwa/connectivity.js';



// 两种入口始终可见；未配置 Key 时，AI 解读入口直接打开设置。
function updateApiKeyStatus(){
  const provider = activeProvider();
  const ready = providerReady(provider);
  const deepseekReady = providerReady(resolveProvider('deepseek'));
  apiKeyStatus.textContent = deepseekReady ? '● 已设置' : '○ 未设置';
  apiKeyStatus.classList.toggle('has-key', deepseekReady);
  apiKeyStatus.classList.toggle('no-key', !deepseekReady);
  document.getElementById('activeProviderName').textContent = providerDisplayName(provider);
  document.getElementById('activeProviderState').textContent = ready ? '已保存' : '待配置';
  const badge = document.getElementById('composerProviderStatus');
  badge.textContent = `${providerDisplayName(provider)} · ${ready ? '已就绪' : '待配置'}`;
  badge.parentElement.dataset.ready = String(ready);
  document.getElementById('providerDraftStatus').hidden = document.getElementById('aiProviderSelect').value === provider.id;
  interpretBtn.setAttribute('aria-haspopup', ready ? 'false' : 'dialog');
  promptBtn.classList.add('ghost');
}


// ---- 价格覆盖输入框的占位数字（灰字提示"不填的话会用这个默认值"）要跟着当前选中的模型走，
// 不然切换模型后这里还显示旧模型的单价，容易让人误以为默认值没变。 ----
function refreshPriceOverridePlaceholders(){
  const base = PRICE_TABLES[loadModelChoice()] || PRICE_TABLES['deepseek-flash'];
  priceHit.placeholder = base.offpeak.hit;
  priceMiss.placeholder = base.offpeak.miss;
  priceOutput.placeholder = base.offpeak.output;
}

function fillPriceOverrideInputs(){
  const o = loadPriceOverride() || {};
  // 输入框回显的是"闲时"单价那一份；peak是保存时按×2自动换算出来的，不用单独读回显
  priceHit.value = (o.offpeak && o.offpeak.hit != null) ? o.offpeak.hit : '';
  priceMiss.value = (o.offpeak && o.offpeak.miss != null) ? o.offpeak.miss : '';
  priceOutput.value = (o.offpeak && o.offpeak.output != null) ? o.offpeak.output : '';
  refreshPriceOverridePlaceholders();
}


// ---- Key 输入框：保存后只显示打码值，防止在框内复制出明文 ----
function lockApiKeyInput(rawKey){
  apiKeyInput.value = maskApiKey(rawKey);
  apiKeyInput.readOnly = true;
  apiKeyInput.classList.add('masked');
}

function unlockApiKeyInput(){
  apiKeyInput.value = '';
  apiKeyInput.readOnly = false;
  apiKeyInput.classList.remove('masked');
}

export function initializeProviderSettings() {
  const el = id => document.getElementById(id);
  const select = el('aiProviderSelect'), base = el('providerBaseUrl');
  const model = el('providerModel'), modelList = el('providerModelList'), key = el('providerKey');
  const feedback = el('providerFeedback'), test = el('testProviderBtn');
  let saved;
  function updateDraftStatus() {
    const switched = select.value !== activeProvider().id;
    const edited = select.value === 'deepseek'
      ? !apiKeyInput.readOnly && !!apiKeyInput.value.trim()
      : base.value.trim() !== (saved?.baseUrl || PROVIDER_BASES[select.value])
        || model.value.trim() !== (saved?.model || '') || !!key.value.trim();
    el('providerDraftStatus').hidden = !switched && !edited;
  }
  function renderDraft() {
    saved = loadProviderSettings().profiles[select.value];
    const official = select.value === 'deepseek';
    el('deepseekKeyFields').hidden = !official;
    el('compatibleProviderFold').open = !official;
    el('modelSelect').closest('.settings-group').hidden = !official;
    el('priceOverrideGroup').hidden = !official;
    base.value = saved?.baseUrl || PROVIDER_BASES[select.value];
    model.value = saved?.model || '';
    modelList?.replaceChildren();
    key.value = '';
    key.placeholder = saved?.key ? '已保存，留空沿用' : '本机接口无鉴权时可留空';
    feedback.textContent = '';
    updateDraftStatus();
  }
  function draft() {
    const id = select.value;
    if (id === 'deepseek') return { provider: resolveProvider(id) };
    const routes = providerEndpoints(base.value);
    const sameOrigin = saved && new URL(saved.baseUrl).origin === new URL(routes.chat).origin;
    const profile = { baseUrl: base.value.trim(), model: model.value.trim(),
      key: key.value.trim() || (sameOrigin ? saved.key : '') };
    return { profile, provider: resolveProvider(id, profile) };
  }
  function resetDraft() {
    select.value = activeProvider().id;
    select.dispatchEvent(new Event('change'));
  }
  select.addEventListener('change', renderDraft);
  base.addEventListener('input', () => {
    key.value = '';
    key.placeholder = '请输入此地址对应的 Key';
    modelList?.replaceChildren();
  });
  for (const input of [base, model, key, apiKeyInput]) input.addEventListener('input', updateDraftStatus);
  el('saveProviderBtn').addEventListener('click', () => {
    try {
      const { profile, provider } = draft();
      if (profile && !providerReady(provider)) throw Error('请填写模型 ID 和接口所需的 Key。');
      if (!saveProviderSettings(provider.id, profile)) return;
      resetDraft();
      updateApiKeyStatus();
      document.dispatchEvent(new Event('ai-provider:change'));
      feedback.textContent = '接口已保存并生效。';
    } catch (error) { feedback.textContent = error.message; }
  });

  let probe = null;
  test.addEventListener('click', async () => {
    if (probe) return;
    if (isOffline()) { feedback.textContent = offlineMessage; return; }
    const controller = new AbortController();
    probe = controller;
    test.disabled = true;
    const timer = setTimeout(() => controller.abort(), 8000);
    feedback.textContent = '正在读取模型列表…';
    try {
      const { provider } = draft();
      const { found, models } = await probeProviderModels(provider, controller.signal);
      if (modelList) {
        modelList.replaceChildren(...models.map(id => {
          const opt = document.createElement('option');
          opt.value = id;
          return opt;
        }));
      }
      feedback.textContent = `模型列表可访问。${found ? '已找到所填模型。' : `列表未找到所填模型（已载入 ${models.length} 个可选模型 ID）。`} 此检测不验证生成权限。`;
    } catch (error) { feedback.textContent = isOffline() ? offlineMessage : error.message; }
    finally { clearTimeout(timer); probe = null; test.disabled = false; }
  });
  el('aiSettings').addEventListener('close', () => { probe?.abort(); resetDraft(); });
  resetDraft();
}

export { updateApiKeyStatus, refreshPriceOverridePlaceholders, fillPriceOverrideInputs, lockApiKeyInput, unlockApiKeyInput };
