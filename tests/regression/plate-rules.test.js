import { expect, test } from 'vitest';
import { evaluatePlateRules } from '../../src/core/plate-rules.js';
import { EIGHT_PALACE_MAP, JIAZI60 } from '../../src/core/constants.js';
import { buildCanonicalCast, normalizeLegacyCast, toLegacyCast } from '../../src/core/normalize.js';
import { lineFromSum } from '../../src/core/physics.js';

const calendar = {
  now: new Date('2025-10-09T12:00:00+08:00'),
  day: JIAZI60.find(day => day.label === '辛亥'),
  ymh: { yearLabel: '乙巳', monthLabel: '丙戌', hourLabel: '甲午' },
  dateText: '',
};

function castByNames(primary, changed = primary) {
  const keyOf = name => Object.keys(EIGHT_PALACE_MAP).find(key => EIGHT_PALACE_MAP[key].name === name);
  const next = keyOf(changed);
  const lines = [...keyOf(primary)].map((bit, index) => lineFromSum(
    bit === '1' ? (bit === next[index] ? 7 : 9) : (bit === next[index] ? 8 : 6)
  ));
  return buildCanonicalCast({ lines, calendar });
}

function lineFacts(line, branches = {}) {
  return evaluatePlateRules({
    lines: [{ position: 5, moving: false, ...line }],
    calendar: { month_branch: branches.month, day_branch: branches.day },
  }).lines;
}

const codes = facts => facts.map(fact => fact.code);

test('only the same moving line and its changed branch form 回头合 or 回头冲', () => {
  const combined = ['子丑', '寅亥', '卯戌', '辰酉', '巳申', '午未'];
  const clashed = ['子午', '丑未', '寅申', '卯酉', '辰戌', '巳亥'];
  const branches = '子丑寅卯辰巳午未申酉戌亥';
  const relations = line => codes(lineFacts(line)).filter(code => ['return-combine', 'return-clash'].includes(code));
  for (const branch of branches) {
    for (const other of branches) {
      const matches = pair => pair === branch + other || pair === other + branch;
      const expected = combined.some(matches) ? ['return-combine'] : clashed.some(matches) ? ['return-clash'] : [];
      const line = { branch, changed: { branch: other } };
      expect(relations({ ...line, moving: true })).toEqual(expected);
      expect(relations(line)).toEqual([]);
    }
  }
  const sample = { branch: '子', moving: true, changed: { branch: '丑' } };
  for (const override of [{ moving: 'false' }, { changed: null }, { branch: 'toString' },
    { changed: { element: '土' } }, { changed: { branch: '未知' } }]) {
    expect(relations({ ...sample, ...override })).toEqual([]);
  }
  expect(codes(lineFacts(sample, { day: '午', month: '午' }))).toEqual([
    'month-clash', 'day-clash', 'return-control', 'return-combine',
  ]);
  const cast = castByNames('地雷复', '巽为风');
  const facts = evaluatePlateRules(cast).lines;
  expect(evaluatePlateRules(normalizeLegacyCast(toLegacyCast(cast))).lines).toEqual(facts);
  expect(facts.filter(f => f.code === 'return-combine').map(f => f.position)).toEqual([1, 2, 3]);
  expect(facts.filter(f => f.code === 'return-clash').map(f => f.position)).toEqual([5, 6]);
});

test('all 64 hexagrams match the named six-combination, six-clash and palace-stage sets', () => {
  const sets = Object.fromEntries(['six-combinations', 'six-clashes', 'wandering', 'returning'].map(code => [code, []]));
  for (const { name } of Object.values(EIGHT_PALACE_MAP)) {
    const result = evaluatePlateRules(castByNames(name));
    for (const fact of result.primary) sets[fact.code].push(name);
    expect(result.changed).toEqual([]);
    expect(result.transition).toEqual([]);
  }
  expect(new Set(sets['six-combinations'])).toEqual(new Set([
    '地雷复', '山火贲', '水泽节', '地天泰', '天地否', '泽水困', '火山旅', '雷地豫',
  ]));
  expect(new Set(sets['six-clashes'])).toEqual(new Set([
    '乾为天', '坤为地', '坎为水', '离为火', '震为雷', '巽为风', '艮为山', '兑为泽', '天雷无妄', '雷天大壮',
  ]));
  expect(new Set(sets.wandering)).toEqual(new Set([
    '火地晋', '雷山小过', '天水讼', '泽风大过', '山雷颐', '地火明夷', '风泽中孚', '水天需',
  ]));
  expect(new Set(sets.returning)).toEqual(new Set([
    '火天大有', '雷泽归妹', '天火同人', '泽雷随', '山风蛊', '地水师', '风山渐', '水地比',
  ]));
  const changed = evaluatePlateRules(castByNames('坎为水', '泽水困'));
  expect(codes(changed.primary)).toEqual(['six-clashes']);
  expect(changed.changed).toMatchObject([{ code: 'six-combinations', pairs: [['寅', '亥'], ['辰', '酉'], ['午', '未']] }]);
});

test.each([
  ['天雷无妄', '雷天大壮', 'echo', ['内卦', '外卦']],
  ['天风姤', '雷风恒', 'echo', ['外卦']],
  ['地风升', '风地观', 'branch-reversal', ['内卦', '外卦']],
  ['风地观', '坤为地', 'branch-reversal', ['外卦']],
  ['巽为风', '风地观', 'branch-reversal', ['内卦']],
  ['水地比', '水风井', 'branch-reversal', ['内卦']],
])('%s to %s classifies %s using the changed half or halves', (primary, changed, code, halves) => {
  const result = evaluatePlateRules(castByNames(primary, changed));
  expect(codes(result.transition)).toEqual([code]);
  expect(result.transition[0].halves.map(half => half.side)).toEqual(halves);
});

test('body reversal and branch reversal are distinct, and an isolated moving clash is not a half', () => {
  for (const [from, to] of [['乾为天', '坤为地'], ['坤为地', '乾为天']]) {
    expect(evaluatePlateRules(castByNames(from, to)).transition).toEqual([{ code: 'body-reversal', from, to }]);
  }
  // A changed trigram alone does not imply reflection.
  expect(evaluatePlateRules(castByNames('艮为山', '泽山咸')).transition).toEqual([]);
  expect(evaluatePlateRules(castByNames('坎为水', '离为火')).transition).toEqual([]);
});

test('伏吟 in one half and 纳甲反吟 in the other can both be recorded', () => {
  const { transition } = evaluatePlateRules(castByNames('地天泰', '风雷益'));
  expect(transition).toEqual([
    { code: 'echo', halves: [{ side: '内卦', before: ['子', '寅', '辰'], after: ['子', '寅', '辰'] }] },
    { code: 'branch-reversal', halves: [{ side: '外卦', before: ['丑', '亥', '酉'], after: ['未', '巳', '卯'] }] },
  ]);
});

test('all twelve branch directions can mark month clash and day clash independently', () => {
  for (const [a, b] of [['子', '午'], ['丑', '未'], ['寅', '申'], ['卯', '酉'], ['辰', '戌'], ['巳', '亥']]) {
    for (const [branch, opposite] of [[a, b], [b, a]]) {
      expect(lineFacts({ branch }, { day: opposite, month: opposite })).toMatchObject([
        { code: 'month-clash', position: 5, branch, month: opposite },
        { code: 'day-clash', position: 5, branch, day: opposite },
      ]);
      expect(lineFacts({ branch }, { day: branch, month: branch })).toEqual([]);
    }
  }
});

test.each([
  ['寅', false, '旺', '暗动'],
  ['子', false, '相', '暗动'],
  ['午', false, '休', '日破'],
  ['辰', false, '囚', '日破'],
  ['酉', false, '死', ''],
  ['寅', true, '旺', ''],
  [null, false, '', ''],
])('日冲 retains its factual label for month %s and moving %s', (month, moving, strength, hint) => {
  const facts = lineFacts({ branch: '卯', moving }, { day: '酉', month });
  expect(facts.at(-1)).toMatchObject({ code: 'day-clash', strength, hint, moving });
  if (!month) expect(codes(facts)).toEqual(['day-clash']);
});

test('all seven classical advance pairs and their reversals require a moving line', () => {
  for (const [a, b] of [['亥', '子'], ['寅', '卯'], ['巳', '午'], ['申', '酉'], ['丑', '辰'], ['辰', '未'], ['未', '戌']]) {
    expect(codes(lineFacts({ branch: a, changed: { branch: b }, moving: true }))).toEqual(['advance']);
    expect(codes(lineFacts({ branch: b, changed: { branch: a }, moving: true }))).toEqual(['retreat']);
    expect(lineFacts({ branch: a, changed: { branch: b } })).toEqual([]);
  }
  for (const [a, b] of [['戌', '丑'], ['丑', '戌'], ['申', '申']]) {
    expect(lineFacts({ branch: a, changed: { branch: b }, moving: true })).toEqual([]);
  }
});

test('return generation and control go from the changed element to its original line', () => {
  const generation = [['木', '火'], ['火', '土'], ['土', '金'], ['金', '水'], ['水', '木']];
  const control = [['木', '土'], ['火', '金'], ['土', '水'], ['金', '木'], ['水', '火']];
  for (const [code, entries] of [['return-generate', generation], ['return-control', control]]) {
    for (const [changed, original] of entries) {
      expect(lineFacts({ element: original, changed: { element: changed }, moving: true })).toMatchObject([
        { code, position: 5, original, changed },
      ]);
      expect(lineFacts({ element: changed, changed: { element: original }, moving: true })).toEqual([]);
    }
  }
});

test.each([
  ['子', '寅', 'fly-generates'],
  ['寅', '子', 'hidden-generates'],
  ['辰', '子', 'fly-controls'],
  ['子', '辰', 'hidden-controls'],
  ['亥', '子', 'fly-hidden-equal'],
])('飞神 %s 伏神 %s gives %s', (branch, hidden, code) => {
  expect(codes(lineFacts({ branch, hidden: { branch: hidden } }))).toEqual([code]);
  expect(lineFacts({ branch, hidden: null })).toEqual([]);
});

test('a legacy snapshot can reuse saved inputs without adding fields or inferring a missing month', () => {
  const original = castByNames('风地观', '坤为地');
  const legacy = toLegacyCast(original);
  delete legacy.monthGanzhi;
  for (const line of legacy.lines) {
    delete line.回头;
    delete line.进退神;
    delete line.伏神与飞神关系;
  }
  const restored = normalizeLegacyCast(legacy);
  const result = evaluatePlateRules(restored);
  expect(result.transition).toEqual(evaluatePlateRules(original).transition);
  expect(codes(result.lines)).not.toContain('month-clash');
  const dayClashes = result.lines.filter(fact => fact.code === 'day-clash');
  expect(dayClashes.length).toBeGreaterThan(0);
  expect(dayClashes.every(fact => !fact.hint)).toBe(true);
  expect(toLegacyCast(restored)).toEqual(legacy);
});
