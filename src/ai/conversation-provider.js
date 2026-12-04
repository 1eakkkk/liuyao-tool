import { activeProvider, providerIdentity } from './provider.js';
import { interpretWithDeepSeek, followUpWithDeepSeek } from './interpreter.js';
import { interpretUnified, followUpUnified } from './unified.js';
import { state } from '../app/state.js';
import { saveActiveConversation } from '../storage/conversation.js';

const conversationProviders = new WeakMap();

async function runWithProviderTracking(fn, args) {
  const identity = providerIdentity(activeProvider());
  const result = await fn(...args);
  const conversation = state.currentConversation;
  conversationProviders.set(conversation, identity);
  if (result.provider === 'compatible') {
    conversation.provider = 'compatible';
    saveActiveConversation();
  }
  return result;
}

async function runFollowUpWithProviderTracking(fn, args) {
  const conversation = state.currentConversation;
  const provider = activeProvider();
  const previous = conversationProviders.get(conversation);
  if (previous ? previous !== providerIdentity(provider) : provider.id !== 'deepseek') {
    throw Error('接口或模型已切换，请先重新开始解读，再继续追问。');
  }
  const previousTokens = conversation?.cumTokens;
  const result = await fn(...args);
  if (result.provider === 'compatible') {
    if (previousTokens === null || result.totalTokens === null) conversation.cumTokens = null;
    conversation.cumCost = null;
    saveActiveConversation();
  }
  return result;
}

export async function interpretWithProvider(...args) {
  return runWithProviderTracking(interpretWithDeepSeek, args);
}

export async function followUpWithProvider(...args) {
  return runFollowUpWithProviderTracking(followUpWithDeepSeek, args);
}

export async function interpretUnifiedWithProvider(...args) {
  return runWithProviderTracking(interpretUnified, args);
}

export async function followUpUnifiedWithProvider(...args) {
  return runFollowUpWithProviderTracking(followUpUnified, args);
}
