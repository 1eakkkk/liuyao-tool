import {expect, test} from 'vitest';
import {buildCanonicalCast} from '../../src/core/normalize.js';
import {lineFromSum} from '../../src/core/physics.js';
import {sharedCastCalendar} from '../../src/ui/calendar-input.js';
import {layoutPlateImage, wrapPlateImageText} from '../../src/ui/plate-image.js';
import {formatPlateText, plateShareFacts} from '../../src/ui/plate-share.js';

const date = {timestamp: Date.parse('2026-10-01T23:17:00+08:00'), offset: 480};
const imprint = '一念六爻 · https://liuyao.1eak.me/';
const measure = value => [...value].reduce((width, character) => width + (/^[\x00-\x7f]$/.test(character) ? 8 : 16), 0);
const values = layout => layout.commands.filter(command => command.kind === 'text').map(command => command.value);
const makeCast = (codes, calendar = sharedCastCalendar(date), daySelectionMode = 'auto') => buildCanonicalCast({
  lines: codes.map(lineFromSum), calendar, daySelectionMode, question: 'Only visible when explicitly included',
});

test('image and text share the time, name and six descending rows of the canonical moving plate', () => {
  const cast = makeCast([8, 9, 7, 9, 9, 8]);
  const facts = plateShareFacts(cast, date);
  const image = layoutPlateImage(facts, '', imprint, measure);
  const printed = values(image);
  const plain = formatPlateText(cast, date);
  expect(image.scale).toBeGreaterThanOrEqual(2);
  expect(facts.date).toContain('23:17 UTC+08:00');
  expect(printed).toContain('23:17 UTC+08:00');
  expect(plain).toContain(facts.date);
  expect(printed).toEqual(expect.arrayContaining(['泽风大过', '地山谦', '旬空：寅、卯', `月破：${facts.monthBreak}`, facts.palace]));
  expect(printed.filter(label => /^[上五四三二初]爻$/.test(label))).toEqual(['上爻', '五爻', '四爻', '三爻', '二爻', '初爻']);
  expect(facts.lines.filter(line => line.moving)).toHaveLength(3);
  for (const line of facts.lines) {
    for (const value of [line.spirit, line.relative, line.stem, line.tag, line.hidden, line.changed].filter(Boolean)) {
      expect(plain).toContain(value);
    }
    expect(printed).toEqual(expect.arrayContaining([line.spirit, line.relative, line.stem, line.state]));
    if (line.hidden) expect(printed).toContain(`伏神：${line.hidden}`);
    if (line.changed) expect(printed).toContain(`变出：${line.changed}`);
  }
  expect(facts.lines.some(line => line.hidden)).toBe(true);
  expect(printed.join('\n')).not.toContain(cast.question.text);
  expect(printed.at(-1)).toBe(imprint);
});

test('static and partial-date plates keep the available facts without introducing a clock or changed hexagram', () => {
  const calendar = sharedCastCalendar(date);
  const codes = [8, 8, 8, 8, 8, 8];
  const staticCast = makeCast(codes, {...calendar, ymh: {...calendar.ymh, hourLabel: '未指定'}});
  const dated = plateShareFacts(staticCast);
  const dayOnly = plateShareFacts(makeCast(codes, {...calendar,
    ymh: {yearLabel: '未指定', monthLabel: '未指定', hourLabel: '未指定'},
    dateText: '公历日期未指定（仅录入日柱）',
  }, 'manual'));
  expect(dated.changed).toBe('');
  expect(dated.monthBreak).toContain('三爻');
  expect(values(layoutPlateImage(dated, '', imprint, measure))).toContain('时柱：未指定');
  expect(dayOnly.monthBreak).toBe('月柱未定');
  const printed = values(layoutPlateImage(dayOnly, '', imprint, measure));
  expect(printed).toEqual(expect.arrayContaining(['公历日期未指定（仅录入日柱）', '日柱：戊申', '月破：月柱未定']));
  expect(printed).not.toContain('变卦');
  expect(printed.join('\n')).not.toContain('UTC');
});

test('measured wrapping preserves paragraphs and intact emoji, and expands the chart for a long question', () => {
  const emoji = '👩🏽‍💻';
  const paragraph = `${'甲乙甲乙'.repeat(45)}\n\n${'OpenRouter'.repeat(22)}${emoji.repeat(15)}`;
  const wrapped = wrapPlateImageText(paragraph, 120, measure);
  expect(wrapped).toContain('');
  expect(wrapped.every(line => measure(line) <= 120)).toBe(true);
  expect(wrapped.join('')).toBe(paragraph.replace(/\n/g, ''));
  expect(wrapped.filter(line => line.includes('💻')).every(line => !line.endsWith('‍') && !line.startsWith('💻'))).toBe(true);

  const facts = plateShareFacts(makeCast([6, 9, 6, 9, 6, 9]), date);
  const without = layoutPlateImage(facts, '', imprint, measure);
  const withQuestion = layoutPlateImage(facts, paragraph, imprint, measure);
  const shortLines = '问\n'.repeat(249) + '终';
  const manyParagraphs = layoutPlateImage(facts, shortLines, imprint, measure);
  expect(withQuestion.height).toBeGreaterThan(without.height);
  expect(values(withQuestion)).toContain('所问问题');
  for (const image of [without, withQuestion, manyParagraphs]) {
    expect(image.commands.every(command => command.y + (command.h ?? command.size) <= image.height)).toBe(true);
    expect(image.height * image.scale).toBeLessThan(4096);
    expect(values(image).at(-1)).toBe(imprint);
  }
  expect(values(manyParagraphs).filter(value => value === '问')).toHaveLength(249);
  expect(values(manyParagraphs)).toContain('终');
});
