import { showConfirm } from '../ui/dialogs.js';
import { isOffline } from './connectivity.js';

const readyMessage = '新版已就绪，关闭后重新打开即可更新。';

export async function initializePwa() {
  if (!import.meta.env.PROD || !window.isSecureContext || !navigator.serviceWorker) return;
  const scope = new URL('./', document.baseURI);
  const workers = navigator.serviceWorker;
  let registration;
  try {
    registration = await workers.register(new URL('sw.js', scope), {scope: scope.pathname, updateViaCache: 'none'});
  } catch {
    // The regular website remains usable if installation is unavailable.
    return;
  }
  if (!registration) return;

  const notice = document.getElementById('pwaUpdate');
  const message = document.getElementById('pwaUpdateMessage');
  const refresh = document.getElementById('pwaRefreshBtn');
  let waiting, requested, checkingRefresh = false, lastCheck = Date.now();

  function showWaiting() {
    if (!registration.active || !registration.waiting || registration.waiting === waiting) return;
    waiting = registration.waiting;
    message.textContent = readyMessage;
    notice.hidden = false;
  }

  function watchInstalling() {
    registration.installing?.addEventListener('statechange', showWaiting);
  }
  registration.addEventListener('updatefound', watchInstalling);
  watchInstalling();
  showWaiting();

  workers.addEventListener('controllerchange', () => {
    if (requested && workers.controller === requested) {
      window.location.reload();
      return;
    }
    notice.hidden = true;
    waiting = undefined;
    showWaiting();
  });

  const checkUpdate = () => {
    if (isOffline()) return;
    lastCheck = Date.now();
    registration.update().catch(() => {});
  };
  window.addEventListener('online', checkUpdate);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastCheck > 60_000) checkUpdate();
  });

  const hasWorkInProgress = () => !!document.querySelector('#castBtn:disabled,#interpretBtn:disabled,#testProviderBtn:disabled');
  const workspaceHasContent = () => !document.getElementById('castSummary').hidden ||
    [...document.querySelectorAll('#castQuestionInput,#questionInput,#manualLines select')].some(input => input.value.trim());

  refresh.addEventListener('click', async () => {
    if (!waiting || checkingRefresh) return;
    if (hasWorkInProgress()) {
      message.textContent = '请完成当前操作，再刷新到新版。';
      return;
    }
    checkingRefresh = true;
    if (workspaceHasContent() && !await showConfirm('刷新会清空当前工作台，已保存的卦簿会保留。', {
      title: '要刷新到新版吗？', okText: '立即刷新', cancelText: '稍后',
    })) {
      checkingRefresh = false;
      return;
    }
    if (hasWorkInProgress() || !registration.waiting) {
      checkingRefresh = false;
      return;
    }
    requested = registration.waiting;
    refresh.disabled = true;
    message.textContent = '正在切换到新版…';
    const channel = new MessageChannel();
    const fail = text => {
      clearTimeout(timer);
      channel.port1.close();
      requested = undefined;
      checkingRefresh = false;
      refresh.disabled = false;
      message.textContent = text;
    };
    const timer = setTimeout(() => fail('暂未完成更新，可以稍后重试。'), 8000);
    channel.port1.onmessage = ({data}) => {
      if (!data.accepted) fail('另一个页面仍在使用，请关闭它后再刷新。');
    };
    requested.postMessage({type: 'SKIP_WAITING'}, [channel.port2]);
  });
}
