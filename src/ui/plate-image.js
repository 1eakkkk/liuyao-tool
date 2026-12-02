const WIDTH = 560;
const SCALE = 2;
const EDGE = 28;
const CONTENT = WIDTH - 2 * EDGE;
const TEXT_FONTS = {
  sans: '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
  serif: '"Noto Serif SC", "Songti SC", STSong, serif',
  digits: 'ui-monospace, Menlo, Consolas, monospace',
};
const graphemes = new Intl.Segmenter('zh', {granularity: 'grapheme'});
const words = new Intl.Segmenter('zh', {granularity: 'word'});

export function wrapPlateImageText(text, maxWidth, measure) {
  return text.replace(/\r\n?/g, '\n').split('\n').flatMap(paragraph => {
    const lines = [];
    let line = '';
    function append(piece) {
      if (line && measure(line + piece) > maxWidth) {
        lines.push(line.trimEnd());
        line = '';
      }
      if (line || piece.trim()) line += piece;
    }
    for (const {segment} of words.segment(paragraph)) {
      if (measure(segment) <= maxWidth) append(segment);
      else for (const {segment: character} of graphemes.segment(segment)) append(character);
    }
    lines.push(line.trimEnd());
    return lines;
  });
}

const style = (size, weight = 400, color = 'ink', family = 'sans') => ({size, color, font: `${weight} ${size}px ${TEXT_FONTS[family]}`});
const type = {
  name: style(33, 600, 'ink', 'serif'),
  heading: style(18, 600),
  copy: style(18),
  detail: style(16, 400, 'muted'),
  date: style(17, 400, 'ink'),
  marker: style(16, 600, 'terra'),
  position: style(16, 600, 'accent'),
  caption: style(15, 400, 'muted'),
  index: style(17, 400, 'muted', 'digits'),
};

export function layoutPlateImage(facts, question, imprint, measure) {
  const commands = [];
  const box = (x, y, w, h, radius, color) => commands.push({kind: 'box', x, y, w, h, radius, color});
  const text = (value, x, y, appearance, align = 'left') =>
    commands.push({kind: 'text', value, x, y, align, ...appearance});
  const drawLines = (lines, x, y, appearance, step) => {
    lines.forEach((line, i) => text(line, x, y + i * step, appearance));
    return y + lines.length * step;
  };
  const wrapped = (value, width, appearance) => wrapPlateImageText(value, width, line => measure(line, appearance.font));

  box(EDGE, EDGE, CONTENT, 208, 22, 'well');
  function diagram(changed) {
    const x = facts.changed ? EDGE + CONTENT * (changed ? .75 : .25) : WIDTH / 2;
    text(changed ? '变卦' : '本卦', x, 46, type.caption, 'center');
    text(changed ? facts.changed : facts.primary, x, 68, type.name, 'center');
    facts.lines.forEach((line, row) => {
      const y = 119 + row * 16;
      const solid = changed && line.moving ? !line.yang : line.yang;
      const moving = !changed && line.moving;
      const color = moving ? 'terra' : 'accent';
      if (solid) box(x - 36, y, 72, 5, 2, color);
      else {
        box(x - 36, y, 31, 5, 2, color);
        box(x + 5, y, 31, 5, 2, color);
      }
      if (moving) text(line.yang ? '○' : '✕', x + 44, y - 7, type.marker);
      if (!changed && line.tag) text(line.tag, x - 64, y - 7, type.caption);
    });
  }
  diagram(false);
  if (facts.changed) {
    diagram(true);
    text('→', WIDTH / 2, 142, type.position, 'center');
  }
  text(facts.palace, WIDTH / 2, 213, type.caption, 'center');

  let y = 252;
  // Keep each date fragment and pillar readably aligned while respecting its source text.
  for (const date of (facts.date || '公历日期未指定').split('　')) {
    const time = date.match(/^(.*?)( \d{2}:\d{2} UTC[+−]\d{2}:\d{2})$/);
    text(time ? time[1] : date, EDGE + 4, y, type.date);
    if (time) text(time[2].trim(), WIDTH - EDGE - 4, y, type.index, 'right');
    y += 26;
  }
  const pillars = facts.pillars?.split('　').filter(Boolean) ?? [];
  if (pillars.length) {
    const step = CONTENT / pillars.length;
    const labels = pillars.map(pillar => wrapped(pillar, step - 24, type.caption));
    const height = 12 + Math.max(...labels.map(lines => lines.length)) * 20;
    labels.forEach((lines, i) => {
      const x = EDGE + i * step;
      box(x, y + 1, step - (i < pillars.length - 1 ? 6 : 0), height, 10, 'well');
      drawLines(lines, x + 9, y + 7, type.caption, 20);
    });
    y += height + 11;
  }
  text(`旬空：${facts.kongwang || '未指定'}`, EDGE + 4, y, type.detail);
  text(`月破：${facts.monthBreak}`, EDGE + CONTENT / 2, y, type.detail);
  y += 42;

  if (question) {
    const paragraphs = question.replace(/\r\n?/g, '\n').replace(/\n(?:[^\S\n]*\n){2,}/g, '\n\n');
    const innerWidth = CONTENT - 36;
    const lines = wrapped(paragraphs, innerWidth, type.copy);
    // Very many short paragraphs can exceed iOS bitmap height limits. Flow them
    // down columns in reading order while retaining each line and the 2× scale.
    const columns = Math.min(6, Math.ceil(lines.length / 44));
    const gap = 16;
    const columnWidth = (innerWidth - (columns - 1) * gap) / columns;
    const questionLines = columns === 1 ? lines : wrapped(paragraphs, columnWidth, type.copy);
    const rows = Math.ceil(questionLines.length / columns);
    const lineHeight = columns === 1 ? 25 : 20;
    box(EDGE, y, CONTENT, 54 + rows * lineHeight, 16, 'well');
    text('所问问题', EDGE + 18, y + 15, type.position);
    for (let i = 0; i < columns; i++) {
      drawLines(questionLines.slice(i * rows, (i + 1) * rows), EDGE + 18 + i * (columnWidth + gap), y + 39, type.copy, lineHeight);
    }
    y += 72 + rows * lineHeight;
  }

  text('六爻排盘', EDGE + 4, y, type.heading);
  y += 34;
  const columns = [44, 122, 197, 272, 378, 497];
  ['爻位', '六神', '六亲', '纳甲五行', '动静', '世应／空'].forEach((label, i) =>
    text(label, columns[i], y, type.caption, i === 5 ? 'center' : 'left'));
  y += 24;
  for (const line of facts.lines) {
    const extra = [line.hidden && `伏神：${line.hidden}`, line.changed && `变出：${line.changed}`].filter(Boolean);
    const details = extra.map(value => {
      const appearance = value.startsWith('变出') ? type.marker : type.detail;
      return {appearance, lines: wrapped(value, CONTENT - 100, appearance)};
    });
    const height = 37 + details.reduce((sum, detail) => sum + detail.lines.length * 24, 0);
    box(EDGE, y, CONTENT, height, 11, line.moving ? 'terraTint' : 'surface');
    const tag = [line.tag, line.empty && '空'].filter(Boolean).join(' · ');
    [line.position, line.spirit, line.relative, line.stem, line.state, tag || '—'].forEach((value, i) => {
      const appearance = line.moving && (i === 0 || i === 4) ? type.marker : (i === 0 ? type.position : type.detail);
      text(value, columns[i], y + 9, appearance, i === 5 ? 'center' : 'left');
    });
    let detailY = y + 32;
    for (const {appearance, lines} of details) {
      detailY = drawLines(lines, columns[1], detailY, appearance, 24);
    }
    y += height + 6;
  }
  text(imprint, WIDTH / 2, y + 14, type.caption, 'center');
  return {width: WIDTH, height: y + 52, scale: SCALE, commands};
}

export async function renderPlateImage(facts, question, imprint, isCurrent) {
  const serifSample = [facts.primary, facts.changed].join('');
  const sansSample = [facts.date, facts.palace, facts.pillars, facts.kongwang, facts.monthBreak, question, imprint,
    ...facts.lines.flatMap(line => Object.values(line).filter(value => typeof value === 'string')),
    '公历日期未指定交节日待定爻位六神六亲纳甲五行动静世应空伏神变出问所月破卦象○✕→'].join('');
  await Promise.all([
    document.fonts.load('600 33px "Noto Serif SC"', serifSample),
    document.fonts.load('400 18px "Noto Sans SC"', sansSample),
    document.fonts.load('600 18px "Noto Sans SC"', sansSample),
    document.fonts.ready,
  ]);
  if (!isCurrent()) return null;

  const theme = getComputedStyle(document.documentElement);
  const colorVars = {
    canvas: '--bg-canvas', well: '--bg-well', surface: '--bg-surface',
    ink: '--ink-primary', muted: '--ink-small', accent: '--accent', terra: '--accent-terra', terraTint: '--accent-terra-tint',
  };
  const colors = Object.fromEntries(Object.entries(colorVars).map(([role, variable]) => [role, theme.getPropertyValue(variable).trim()]));
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');
  const {width, height, scale, commands} = layoutPlateImage(facts, question, imprint, (text, font) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  });
  canvas.width = width * scale;
  canvas.height = height * scale;
  ctx.scale(scale, scale);
  ctx.fillStyle = colors.canvas;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'top';
  for (const command of commands) {
    ctx.fillStyle = colors[command.color];
    if (command.kind === 'text') {
      ctx.font = command.font;
      ctx.textAlign = command.align;
      ctx.fillText(command.value, command.x, command.y);
    } else {
      ctx.beginPath();
      ctx.roundRect(command.x, command.y, command.w, command.h, command.radius);
      ctx.fill();
    }
  }
  try {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob?.size) throw new Error('PNG encoding failed');
    // Share, download and long-press preview all use this single encoded PNG.
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return {blob, dataUrl};
  } finally {
    canvas.width = canvas.height = 0;
  }
}
