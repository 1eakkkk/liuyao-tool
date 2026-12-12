import { describe, expect, it } from 'vitest';
import { buildCanonicalCast } from '../../src/core/normalize.js';
import { buildUnifiedPlateText, checkReadingFacts } from '../../src/ai/unified.js';
import { lineFromSum } from '../../src/core/physics.js';
import { sharedCastCalendar } from '../../src/ui/calendar-input.js';
import { decodePlateShare, encodePlateShare, formatPlateAiPrompt, formatPlateText } from '../../src/ui/plate-share.js';

const time = { timestamp: Date.parse('2026-10-01T23:17:00+08:00'), offset: 480 };
const sums = [8, 9, 7, 9, 9, 8];
const chart = (codes = sums) => buildCanonicalCast({
  lines: codes.map(lineFromSum), calendar: sharedCastCalendar(time),
  question: 'private question', castId: 'private-id',
});

describe('text plate', () => {
  it('uses the actual cast, with descending aligned lines and month break from the rules engine', () => {
    const text = formatPlateText(chart(), time);
    expect(text).toContain('公历：2026年10月1日 23:17 UTC+08:00');
    expect(text).toContain('年柱：丙午　月柱：丁酉　日柱：戊申　时柱：壬子');
    expect(text).toContain('旬空：寅、卯');
    expect(text).toContain('本卦：泽风大过（震宫');
    expect(text).toContain('变卦：地山谦');
    const rows = text.split('\n').filter(line => /^[上五四三二初]爻/.test(line));
    expect(rows.map(row => row.slice(0, 2))).toEqual(['上爻', '五爻', '四爻', '三爻', '二爻', '初爻']);
    expect(rows.some(row => row.includes('子孙') && row.includes('世'))).toBe(true);
    expect(rows.some(row => row.includes('老阳（动）'))).toBe(true);
    expect(text).toContain('由 一念六爻 (https://liuyao.1eak.me/) 排盘');
    expect(text).not.toContain('private');

    const monthBreakChart = chart([8, 8, 8, 8, 8, 8]);
    expect(formatPlateText(monthBreakChart)).not.toContain('变卦：');
    expect(formatPlateText(monthBreakChart)).toContain('月破：三爻');
  });
});

describe('one-click AI prompt', () => {
  it('reports both return relations in the AI data and checks claims by line', () => {
    const cast = chart([9, 6, 6, 8, 6, 6]);
    for (const text of [buildUnifiedPlateText(cast), formatPlateAiPrompt(cast, time)]) {
      expect(text).toContain('回头合');
      expect(text).toContain('回头冲');
    }
    expect(checkReadingFacts('第1爻回头合。第5爻回头冲。第4爻没有回头合。', cast).warnings).toEqual([]);
    const { warnings } = checkReadingFacts('第1爻回头冲。第5爻回头合。', cast);
    expect(warnings.join('')).toContain('第 1 爻并非回头冲');
    expect(warnings.join('')).toContain('第 5 爻并非回头合');
  });

  it('includes the question, current cast, method and linked classical references', () => {
    const prompt = formatPlateAiPrompt(chart(), time);
    expect(prompt).toContain('角色设定');
    expect(prompt).toContain('提问者的问题是：private question');
    expect(prompt).toContain('本卦：泽风大过　变卦：地山谦');
    expect(prompt).toContain('公历：2026年10月1日 23:17 UTC+08:00');
    expect(prompt).toContain('本盘规则标注');
    expect(prompt).toContain('《增删卜易》· 动变生克冲合章 https://');
    expect(prompt).not.toContain('private-id');
  });

  it('identifies a restored plate and leaves a question placeholder', () => {
    const cast = chart();
    cast.meta.source = 'shared';
    cast.question.text = '';
    const prompt = formatPlateAiPrompt(cast, time);
    expect(prompt).toContain('按分享链接所含的原始六爻与起卦时间还原');
    expect(prompt).toContain('提问者的问题是：（请在这里填写想问的问题）');
  });
});

describe('plate share links', () => {
  it('round-trips all four line codes and the original time using only two parameters', () => {
    const source = chart([6, 7, 8, 9, 6, 9]);
    const url = new URL(encodePlateShare(source, time));
    expect(url.origin).toBe('https://liuyao.1eak.me');
    expect([...url.searchParams.keys()]).toEqual(['c', 't']);
    expect(url.href).not.toContain('private');
    const decoded = decodePlateShare(url.search);
    expect(decoded).toEqual({ lines: [6, 7, 8, 9, 6, 9], time });
    expect(sharedCastCalendar(decoded.time).day.label).toBe('戊申');
    expect(sharedCastCalendar({ ...time, offset: 540 }).day.label).toBe('己酉');
    expect(encodePlateShare(source, null)).toBeNull();
  });

  it.each([
    '', '?c=678969', '?t=0.480', '?c=678960&t=0.480', '?c=67896&t=0.480',
    '?c=678969&c=888888&t=0.480', '?c=678969&t=0.480&t=0.0', '?c=678969&t=0.999',
    '?c=678969&t=zzzzzzzzz.0', '?c=678969&t=-zzzzzzzzz.0', '?c=678969&t=0.NaN', '?c=678969&t=0.0%0Afoo',
  ])('rejects missing, duplicate or invalid inputs (%s)', query => {
    expect(decodePlateShare(query)).toBeNull();
  });
});
