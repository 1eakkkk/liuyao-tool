import { appLink, mobileChat } from './chat-launch.js';
import { evaluateRules } from '../rules/engine.js';
import { buildUnifiedExportPrompt } from '../ai/unified.js';
import { copyTextToClipboard } from './helpers.js';
import { bindSheet, bindSheetGrip, showToast } from './dialogs.js';

const SITE_URL = 'https://liuyao.1eak.me/';
const positions = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
const plateTimes = new WeakMap();
const element = id => document.getElementById(id);

export function rememberPlateTime(cast, time) {
  plateTimes.set(cast, time);
}

function validTime({ timestamp, offset }) {
  if (!Number.isSafeInteger(timestamp) || !Number.isInteger(offset) || Math.abs(offset) > 14 * 60) return false;
  const year = new Date(timestamp + offset * 60_000).getUTCFullYear();
  return year >= 1900 && year <= 2100;
}

export function encodePlateShare(cast, time) {
  if (!time || !validTime(time)) return null;
  const codes = cast.lines.map(line => line.yin_yang === 'yang'
    ? (line.moving ? 9 : 7)
    : (line.moving ? 6 : 8)).join('');
  const url = new URL(SITE_URL);
  url.searchParams.set('c', codes);
  // A timestamp alone would use the recipient's time zone for day and hour pillars.
  url.searchParams.set('t', `${time.timestamp.toString(36)}.${time.offset}`);
  return url.href;
}

export function decodePlateShare(search) {
  const params = new URLSearchParams(search);
  const codes = params.getAll('c'), times = params.getAll('t');
  if (codes.length !== 1 || times.length !== 1 || !/^[6-9]{6}$/.test(codes[0])) return null;
  const match = /^(-?[0-9a-z]{1,9})\.(-?\d{1,3})$/.exec(times[0]);
  if (!match) return null;
  const time = { timestamp: Number.parseInt(match[1], 36), offset: Number(match[2]) };
  if (!validTime(time)) return null;
  return { lines: Array.from(codes[0], Number), time };
}

function civilTime({ timestamp, offset }) {
  const clock = new Date(timestamp + offset * 60_000).toISOString().slice(11, 16);
  const pad = n => String(n).padStart(2, '0');
  const absolute = Math.abs(offset);
  return `${clock} UTC${offset < 0 ? '−' : '+'}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
}

function plateDate(cast, time) {
  const date = cast.display.date_text;
  return time ? date.replace(/(日)(?=　|$)/, `$1 ${civilTime(time)}`) : date;
}

export function plateShareFacts(cast, time) {
  const { display, hexagram, calendar } = cast;
  const monthBreaks = evaluateRules(cast).hits
    .filter(hit => hit.rule_id === 'MONTH-CLASH-001')
    .map(hit => positions[hit.target.line - 1]).reverse();
  const stemElement = part => `${part.ganzhi}${part.element}`;
  return {
    date: plateDate(cast, time),
    pillars: display.four_pillars_text,
    kongwang: calendar.kongwang.join('、'),
    monthBreak: calendar.month_branch ? monthBreaks.join('、') || '无' : '月柱未定',
    primary: hexagram.primary.name,
    changed: hexagram.changed?.name ?? '',
    palace: display.palace_text,
    lines: cast.lines.slice().reverse().map(line => ({
      position: positions[line.position - 1],
      spirit: line.spirit,
      hidden: line.hidden ? line.hidden.relative + stemElement(line.hidden) : '',
      relative: line.relative,
      stem: stemElement(line),
      tag: line.is_shi ? '世' : line.is_ying ? '应' : '',
      empty: line.is_kongwang,
      yang: line.yin_yang === 'yang',
      moving: line.moving,
      state: line.state_text,
      changed: line.changed ? line.changed.relative + stemElement(line.changed) : '',
    })),
  };
}

export function formatPlateText(cast, time) {
  const facts = plateShareFacts(cast, time);
  const headings = ['爻位', '六神', '伏神', '六亲', '干支五行', '世应', '动静', '变爻'];
  const widths = [2, 2, 5, 2, 4, 2, 5, 5];
  const row = cells => cells.map((cell, i) => cell.padEnd(widths[i], '　')).join('　').trimEnd();
  const lines = facts.lines.map(line => row([
    line.position, line.spirit, line.hidden || '－', line.relative, line.stem,
    line.tag || '－', line.state.split('→')[0] + (line.moving ? '（动）' : ''), line.changed || '－',
  ]));
  return [
    `起卦时间：${facts.date}`, facts.pillars,
    `旬空：${facts.kongwang}　月破：${facts.monthBreak}`,
    `本卦：${facts.primary}（${facts.palace}）`,
    ...(facts.changed ? [`变卦：${facts.changed}`] : []),
    '', row(headings), ...lines, '', `由 一念六爻 (${SITE_URL}) 排盘`,
  ].join('\n');
}

export function formatPlateAiPrompt(cast, time) {
  return buildUnifiedExportPrompt(cast, { plateDateText: plateDate(cast, time) });
}

let currentCast = null, currentQuestion;
let closePlateImage;

let copyVersion = 0;

function resetCopy(cast) {
  copyVersion++;
  element('plateCopyFallback').hidden = true;
  element('plateCopyFallback').value = '';
  element('openAiChat').hidden = true;
  element('retryChatApp').hidden = true;
  element('manualPrompt').hidden = true;
  element('platePromptHint').textContent = cast?.question?.text?.trim()
    ? '选一个常用的 AI，问题和卦盘会一起复制。到对话框粘贴后再发送。'
    : '选一个 AI 复制卦盘。粘贴后请补上问题再发送。';
}

export function updatePlateShare(cast) {
  if (currentCast !== cast || currentQuestion !== cast?.question.text) {
    currentQuestion = cast?.question.text;
    closePlateImage?.();
    resetCopy(cast);
  }
  currentCast = cast;
  const available = !!cast && !!encodePlateShare(cast, plateTimes.get(cast));
  element('copyPlateShareBtn').disabled = !available;
  element('plateShareLimit').hidden = !cast || available;
  element('plateSharedNotice').hidden = cast?.meta.source !== 'shared';
}

export function initializePlateShare() {
  const fallback = element('plateCopyFallback');
  const manual = element('manualPrompt');
  const hint = element('platePromptHint');
  const link = element('openAiChat');
  const choices = document.querySelectorAll('.chat-choices [data-chat]');
  const retry = element('retryChatApp');
  const mobile = mobileChat(navigator);
  if (mobile) {
    element('handoffTitle').textContent = '复制并尝试打开 App';
    if (navigator.share) {
      const share = element('sharePrompt');
      share.hidden = false;
      share.onclick = async () => {
        if (!currentCast) return;
        copyVersion++;
        try {
          await navigator.share({ text: formatPlateAiPrompt(currentCast, plateTimes.get(currentCast)) });
        } catch (error) {
          if (error.name !== 'AbortError') showToast('无法分享，请复制后粘贴');
        }
      };
    }
  }

  function showLink(destination) {
    link.href = destination.dataset.chat;
    link.textContent = mobile ? destination.textContent + ' 网页版' : '打开 ' + destination.textContent + ' ↗';
    link.hidden = false;
  }

  function selectText(text) {
    fallback.value = text;
    fallback.hidden = false;
    fallback.focus();
    fallback.select();
    fallback.setSelectionRange(0, text.length);
    hint.textContent = '长按文本框，选择“全选”再点“复制”。';
  }

  async function copy(text, { message, chat } = {}) {
    const cast = currentCast;
    resetCopy(cast);
    const version = copyVersion;
    const stale = () => version !== copyVersion || element('castNext').hidden || !cast;
    try {
      await copyTextToClipboard(text);
    } catch {
      if (stale()) return;
      if (chat) showLink(chat);
      selectText(text);
      showToast('无法自动复制，请手动复制');
      return;
    }
    if (stale()) return;
    if (!message) {
      showLink(chat || choices[0]);
      manual.hidden = false;
      const question = cast.question?.text?.trim();
      hint.textContent = (question ? '已复制问题和卦盘。' : '已复制卦盘。粘贴后请补上问题。') +
        (mobile && chat
          ? (/MicroMessenger/i.test(navigator.userAgent) ? '微信没跳转？' : '没打开？') +
            '请切到' + chat.textContent + '，长按对话框粘贴并发送。'
          : '在 AI 对话框粘贴并发送。');
      if (chat && mobile) {
        retry.href = appLink(mobile, chat.dataset, location.href);
        retry.hidden = false;
        if (!document.hidden) {
          try { retry.click(); } catch { retry.focus(); }
        }
      } else if (chat) {
        try { window.open(link.href, '_blank', 'noopener,noreferrer'); }
        catch { link.focus(); }
      }
    }
    showToast(message || '已复制，请到 AI 对话框粘贴', 'success');
  }

  function copyPrompt(chat) {
    if (currentCast) copy(formatPlateAiPrompt(currentCast, plateTimes.get(currentCast)), { chat });
  }
  for (const button of choices) button.addEventListener('click', () => copyPrompt(button));
  manual.addEventListener('click', () => {
    if (currentCast) selectText(formatPlateAiPrompt(currentCast, plateTimes.get(currentCast)));
  });
  element('copyPlateTextBtn').addEventListener('click', () => {
    if (currentCast) copy(formatPlateText(currentCast, plateTimes.get(currentCast)), { message: '已复制文本排盘' });
  });
  element('copyPlatePromptBtn').addEventListener('click', () => {
    copyPrompt();
  });
  element('copyPlateShareBtn').addEventListener('click', () => {
    if (!currentCast) return;
    const link = encodePlateShare(currentCast, plateTimes.get(currentCast));
    if (link) copy(link, { message: '已复制分享链接' });
  });
  closePlateImage = initializePlateImage();
}

function initializePlateImage() {
  const open = element('openPlateImageBtn');
  const dialog = element('plateImageDialog');
  const dismiss = element('closePlateImageBtn');
  const include = element('plateImageIncludeQuestion');
  const noQuestion = element('plateImageNoQuestion');
  const figure = element('plateImageFigure');
  const preview = element('plateImagePreview');
  const status = element('plateImageStatus');
  const retry = element('retryPlateImageBtn');
  const actions = element('plateImageActions');
  const download = element('downloadPlateImageBtn');
  const original = element('openPlateImageOriginal');
  const copy = element('copyPlateImageBtn');
  const share = element('sharePlateImageBtn');
  const body = dialog.querySelector('.plate-image-body');
  const root = document.documentElement;
  let source, question, file, objectUrl, renderId = 0;

  const themeObserver = new MutationObserver(() => {
    if (dialog.classList.contains('sheet-visible')) draw({ keepPreview: true });
  });
  const sheet = bindSheet(dialog, () => {
    themeObserver.disconnect();
    resetImage();
    source = null;
    question = '';
    if (open.getClientRects().length) open.focus({preventScroll: true});
  });

  function resetImage() {
    renderId++;
    file = null;
    body.classList.remove('is-loading');
    preview.classList.remove('is-updating');
    figure.hidden = actions.hidden = retry.hidden = true;
    preview.removeAttribute('src');
    download.removeAttribute('href');
    original.removeAttribute('href');
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }

  async function draw({ keepPreview = false } = {}) {
    const canKeep = keepPreview && !figure.hidden && !!preview.getAttribute('src');
    let id;
    if (canKeep) {
      id = ++renderId;
      retry.hidden = true;
      preview.classList.add('is-updating');
      status.textContent = '正在更新长图…';
    } else {
      resetImage();
      id = renderId;
      body.classList.add('is-loading');
      status.textContent = '正在生成长图…';
    }
    try {
      const text = include.getAttribute('aria-checked') === 'true' ? question : '';
      const { renderPlateImage } = await import('./plate-image.js');
      if (id !== renderId || !dialog.classList.contains('sheet-visible')) return;
      const image = await renderPlateImage(source, text, `一念六爻 · ${SITE_URL}`,
        () => id === renderId && dialog.classList.contains('sheet-visible'));
      if (id !== renderId || !dialog.classList.contains('sheet-visible')) return;
      const {blob, dataUrl} = image;
      const date = source.date?.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/)?.slice(1)
        .map(part => part.padStart(2, '0')).join('-');
      const previousUrl = objectUrl;
      file = new File([blob], date ? `一念六爻-排盘-${date}.png` : '一念六爻-排盘.png', {type: 'image/png'});
      objectUrl = URL.createObjectURL(blob);
      download.href = original.href = objectUrl;
      download.download = file.name;
      preview.src = dataUrl;
      preview.alt = `${source.primary}${source.changed ? `变${source.changed}` : ''}的六爻排盘长图`;
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      copy.hidden = !(window.isSecureContext && window.ClipboardItem && navigator.clipboard?.write &&
        (typeof ClipboardItem.supports !== 'function' || ClipboardItem.supports('image/png')));
      share.hidden = !(navigator.share && navigator.canShare?.({files: [file]}));
      body.classList.remove('is-loading');
      preview.classList.remove('is-updating');
      status.textContent = '';
      figure.hidden = actions.hidden = false;
    } catch {
      if (id !== renderId || !dialog.classList.contains('sheet-visible')) return;
      resetImage();
      status.textContent = '长图暂未生成，可以重试。';
      retry.hidden = false;
    }
  }

  open.addEventListener('click', () => {
    if (!currentCast) return;
    source = plateShareFacts(currentCast, plateTimes.get(currentCast));
    question = currentCast.question?.text?.trim() ?? '';
    include.setAttribute('aria-checked', 'false');
    include.classList.remove('on');
    include.disabled = !question;
    noQuestion.hidden = !!question;
    if (question) include.removeAttribute('aria-describedby');
    else include.setAttribute('aria-describedby', noQuestion.id);
    sheet.open();
    dialog.querySelector('.drawer-body').scrollTop = 0;
    dismiss.focus({preventScroll: true});
    themeObserver.observe(root, {attributes: true, attributeFilter: ['data-accent', 'data-theme']});
    draw();
  });
  dismiss.addEventListener('click', () => sheet.close());
  bindSheetGrip(dialog, sheet.close);
  include.addEventListener('click', () => {
    const enabled = include.classList.toggle('on');
    include.setAttribute('aria-checked', String(enabled));
    draw({ keepPreview: enabled });
  });
  retry.addEventListener('click', () => draw());
  copy.addEventListener('click', async () => {
    const id = renderId;
    try {
      await navigator.clipboard.write([new ClipboardItem({'image/png': file})]);
      if (id === renderId) status.textContent = '已复制图片';
    } catch {
      if (id === renderId) status.textContent = '无法复制图片，可以下载或长按保存。';
    }
  });
  share.addEventListener('click', async () => {
    const id = renderId;
    try {
      await navigator.share({files: [file]});
    } catch (error) {
      if (id === renderId && error.name !== 'AbortError') status.textContent = '无法打开系统分享，可以下载或长按保存。';
    }
  });
  return () => {
    if (!dialog.open) return;
    resetImage();
    sheet.close();
  };
}
