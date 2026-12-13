import { expect, test } from 'vitest';
import { JIAZI60 } from '../../src/core/constants.js';
import { buildCanonicalCast, normalizeLegacyCast, toLegacyCast } from '../../src/core/normalize.js';
import { lineFromSum } from '../../src/core/physics.js';
import { localReading } from '../../src/ui/local-reading.js';

const calendar = {
  now: new Date('2026-10-09T12:00:00+08:00'), day: JIAZI60[0],
  ymh: { yearLabel: '丙午', monthLabel: '戊戌', hourLabel: '庚午' }, dateText: '',
};
const castFor = sums => buildCanonicalCast({
  lines: sums.map(lineFromSum), calendar, question: 'private question',
});

test('64 primary and changed hexagrams have their own local reading for all 4096 casts', () => {
  const meanings = new Set();
  const relations = new Set();
  for (let i = 0; i < 4096; i++) {
    const sums = Array.from({length:6}, (_, j) => 6 + ((i >> (2 * j)) & 3));
    const cast = castFor(sums);
    const { summary, pair, notes } = localReading(cast);
    const count = sums.filter(v => v === 6 || v === 9).length;
    expect(summary).toContain(cast.hexagram.primary.name);
    expect(summary + pair + notes.join('')).not.toMatch(/undefined|null|private question|必然|一定会/);
    expect(notes.filter(row => /阴变阳|阳变阴/.test(row))).toHaveLength(count);
    expect(pair).toMatch(/爻为世，.爻为应/);
    relations.add(pair.split('（').at(-1));
    if (count) {
      expect(summary).toContain(cast.hexagram.changed.name);
      expect(summary).toContain(count + ' 条动爻');
    } else {
      expect(summary).toContain('静卦');
      expect(summary).not.toContain('变卦');
      meanings.add(summary.replace(cast.hexagram.primary.name, ''));
    }
  }
  expect(meanings.size).toBe(64);
  expect(relations.size).toBe(5);
}, 30000);

test('guide explains the same cast consistently without implying a personalized answer', () => {
  const cast = castFor([9, 6, 6, 8, 6, 6]);
  const guide = localReading(cast);
  expect(guide.summary).toMatch(/本卦“地雷复”常解为/);
  cast.question.text = '另一个问题';
  expect(localReading(cast)).toEqual(guide);
});

test('line notes preserve coexisting relations, calendar facts, and old records', () => {
  const cast = castFor([9, 6, 6, 8, 6, 6]);
  const before = structuredClone(cast);
  const reading = localReading(cast);
  expect(reading.notes[0]).toMatch(/初爻.*阳变阴.*回头克.*回头合/);
  expect(reading.notes.join('')).toMatch(/五爻.*回头冲/);
  expect(reading.notes.join('')).toContain('月破');
  expect(reading.notes.join('')).toContain('旬空');
  expect(cast).toEqual(before);
  expect(localReading(normalizeLegacyCast(toLegacyCast(cast)))).toEqual(reading);
  const dayClash = castFor([7, 7, 7, 7, 7, 7]);
  expect(localReading(dayClash).notes.join('')).toContain('日冲');
});

test('missing old chart data never invents positions, judgments or changed names', () => {
  const cast = castFor([8, 8, 8, 8, 8, 8]);
  for (const line of cast.lines) delete line.is_shi;
  cast.hexagram.primary.name = '未知';
  const {pair, summary} = localReading(cast);
  expect(pair).toBe('');
  expect(summary).toContain('静卦');
  expect(summary).not.toContain('未知');
});
