import { evaluateRules } from '../rules/engine.js';
import { copyTextToClipboard } from './helpers.js';
import { showToast } from './dialogs.js';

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

export function formatPlateText(cast, time) {
  const { display, hexagram, calendar } = cast;
  const monthBreaks = evaluateRules(cast).hits
    .filter(hit => hit.rule_id === 'MONTH-CLASH-001')
    .map(hit => positions[hit.target.line - 1]).reverse();
  const date = time ? display.date_text.replace(/(日)(?=　|$)/, `$1 ${civilTime(time)}`) : display.date_text;
  const headings = ['爻位', '六神', '伏神', '六亲', '干支五行', '世应', '动静', '变爻'];
  const widths = [2, 2, 5, 2, 4, 2, 5, 5];
  const row = cells => cells.map((cell, i) => cell.padEnd(widths[i], '　')).join('　').trimEnd();
  const stemElement = part => `${part.ganzhi}${part.element}`;
  const lines = cast.lines.slice().reverse().map(line => row([
    positions[line.position - 1], line.spirit,
    line.hidden ? line.hidden.relative + stemElement(line.hidden) : '－',
    line.relative, stemElement(line), line.is_shi ? '世' : line.is_ying ? '应' : '－',
    line.state_text.split('→')[0] + (line.moving ? '（动）' : ''),
    line.changed ? line.changed.relative + stemElement(line.changed) : '－',
  ]));
  return [
    `起卦时间：${date}`, display.four_pillars_text,
    `旬空：${calendar.kongwang.join('、')}　月破：${calendar.month_branch ? monthBreaks.join('、') || '无' : '月柱未定'}`,
    `本卦：${hexagram.primary.name}（${display.palace_text}）`,
    ...(hexagram.changed ? [`变卦：${hexagram.changed.name}`] : []),
    '', row(headings), ...lines, '', `由 一念六爻 (${SITE_URL}) 排盘`,
  ].join('\n');
}

let currentCast = null;

export function updatePlateShare(cast) {
  if (currentCast !== cast) {
    const fallback = element('plateCopyFallback');
    fallback.hidden = true;
    fallback.value = '';
  }
  currentCast = cast;
  const available = !!cast && !!encodePlateShare(cast, plateTimes.get(cast));
  element('copyPlateShareBtn').disabled = !available;
  element('plateShareLimit').hidden = !cast || available;
  element('plateSharedNotice').hidden = cast?.meta.source !== 'shared';
}

export function initializePlateShare() {
  async function copy(text, message) {
    const cast = currentCast;
    const fallback = element('plateCopyFallback');
    fallback.hidden = true;
    try {
      await copyTextToClipboard(text);
      showToast(message, 'success');
    } catch {
      if (cast !== currentCast || element('castNext').hidden) return;
      fallback.value = text;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
      showToast('无法自动复制，请在文本框中手动复制');
    }
  }
  element('copyPlateTextBtn').addEventListener('click', () => {
    if (currentCast) copy(formatPlateText(currentCast, plateTimes.get(currentCast)), '已复制文本排盘');
  });
  element('copyPlateShareBtn').addEventListener('click', () => {
    if (!currentCast) return;
    const link = encodePlateShare(currentCast, plateTimes.get(currentCast));
    if (link) copy(link, '已复制分享链接');
  });
}
