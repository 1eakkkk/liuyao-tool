import { BRANCH_EL, EIGHT_PALACE_MAP, LIUCHONG_PAIR, LIUHE_PAIR, NAJIA, TRIGRAM_BY_KEY, WX } from './constants.js';
import { computeJinTuiShen, getFeishenFushenRelation, getHuitouRelation, getYuelingState } from './relations.js';

const advanceCodes = { 进神: 'advance', 退神: 'retreat' };
const returnCodes = { 回头生: 'return-generate', 回头克: 'return-control' };
const hiddenCodes = {
  飞神生伏神: 'fly-generates', 伏神生飞神: 'hidden-generates',
  飞神克伏神: 'fly-controls', 伏神克飞神: 'hidden-controls', 飞伏比和: 'fly-hidden-equal',
};

function branchOf(value) {
  return typeof value === 'string' && Object.hasOwn(BRANCH_EL, value) ? value : null;
}

function elementOf(line, branch) {
  return branch ? BRANCH_EL[branch] : WX.includes(line.element) ? line.element : '';
}

function plateShape(key) {
  const palace = EIGHT_PALACE_MAP[key];
  const lower = TRIGRAM_BY_KEY[key.slice(0, 3)].name;
  const upper = TRIGRAM_BY_KEY[key.slice(3)].name;
  const branches = [...NAJIA[lower].inner, ...NAJIA[upper].outer].map(ganzhi => ganzhi[1]);
  return { ...palace, lower, upper, branches };
}

function shapeRules(shape) {
  const facts = [];
  const pairs = [0, 1, 2].map(index => [shape.branches[index], shape.branches[index + 3]]);
  if (pairs.every(([a, b]) => LIUHE_PAIR[a] === b)) facts.push({ code: 'six-combinations', pairs });
  if (pairs.every(([a, b]) => LIUCHONG_PAIR[a] === b)) facts.push({ code: 'six-clashes', pairs });
  if (shape.type === '游魂') facts.push({ code: 'wandering' });
  if (shape.type === '归魂') facts.push({ code: 'returning' });
  return facts.map(fact => ({ ...fact, name: shape.name, palace: shape.palace }));
}

function transitionRules(primary, changed) {
  const echo = [], reversal = [];
  for (const [side, label, start] of [['lower', '内卦', 0], ['upper', '外卦', 3]]) {
    if (primary[side] === changed[side]) continue;
    const before = primary.branches.slice(start, start + 3);
    const after = changed.branches.slice(start, start + 3);
    const detail = { side: label, before, after };
    if (before.every((branch, index) => branch === after[index])) echo.push(detail);
    if (before.every((branch, index) => LIUCHONG_PAIR[branch] === after[index])) reversal.push(detail);
  }
  const facts = [];
  if (echo.length) facts.push({ code: 'echo', halves: echo });
  if (reversal.length) facts.push({ code: 'branch-reversal', halves: reversal });
  if ([primary.name, changed.name].includes('乾为天') && [primary.name, changed.name].includes('坤为地')) {
    facts.push({ code: 'body-reversal', from: primary.name, to: changed.name });
  }
  return facts;
}

function hexagramRules(cast) {
  const empty = { primary: [], changed: [], transition: [] };
  if (cast.lines.length !== 6 || cast.lines.some((line, index) =>
    line.position !== index + 1 || !['yin', 'yang'].includes(line.yin_yang) || typeof line.moving !== 'boolean'
  )) return empty;

  const primary = plateShape(cast.lines.map(line => line.yin_yang === 'yang' ? '1' : '0').join(''));
  const recordedName = cast.hexagram?.primary?.name;
  if (recordedName && recordedName !== primary.name) return empty;
  const result = { ...empty, primary: shapeRules(primary) };
  if (!cast.lines.some(line => line.moving)) return result;

  // A changed trigram supplies three new branches. Its unchanged lines are
  // absent from .changed on individual lines, so use the existing Najia table.
  const changed = plateShape(cast.lines.map(line => (line.yin_yang === 'yang') !== line.moving ? '1' : '0').join(''));
  const recordedChange = cast.hexagram?.changed?.name;
  if (recordedChange && recordedChange !== changed.name) return result;
  return { ...result, changed: shapeRules(changed), transition: transitionRules(primary, changed) };
}

function lineRules(line, month, day) {
  const branch = branchOf(line.branch);
  const element = elementOf(line, branch);
  const original = branch ? branch + element : element;
  const facts = [];
  if (branch && month && LIUCHONG_PAIR[branch] === month) facts.push({ code: 'month-clash', branch, original, month });
  if (branch && day && LIUCHONG_PAIR[branch] === day) {
    const strength = month ? getYuelingState(month, element) : '';
    let hint = '';
    if (line.moving === false && ['旺', '相'].includes(strength)) hint = '暗动';
    if (line.moving === false && ['休', '囚'].includes(strength)) hint = '日破';
    facts.push({ code: 'day-clash', branch, original, day, strength, hint, moving: line.moving });
  }
  if (line.moving && line.changed) {
    const changedBranch = branchOf(line.changed.branch);
    const changedElement = elementOf(line.changed, changedBranch);
    const changed = changedBranch ? changedBranch + changedElement : changedElement;
    const advance = advanceCodes[computeJinTuiShen(branch, changedBranch)];
    const returning = returnCodes[getHuitouRelation(element, changedElement)];
    if (advance) facts.push({ code: advance, original, changed });
    if (returning) facts.push({ code: returning, original, changed, element, changedElement });
    if (line.moving === true && branch && changedBranch) {
      if (LIUHE_PAIR[branch] === changedBranch) facts.push({ code: 'return-combine', original, changed });
      if (LIUCHONG_PAIR[branch] === changedBranch) facts.push({ code: 'return-clash', original, changed });
    }
  }
  if (line.hidden) {
    const hiddenBranch = branchOf(line.hidden.branch);
    const hiddenElement = elementOf(line.hidden, hiddenBranch);
    const relation = hiddenCodes[getFeishenFushenRelation(element, hiddenElement)];
    if (relation) facts.push({ code: relation, original, hidden: hiddenBranch ? hiddenBranch + hiddenElement : hiddenElement });
  }
  return facts.map(fact => ({ ...fact, position: line.position }));
}

export function evaluatePlateRules(cast) {
  const month = branchOf(cast.calendar?.month_branch);
  const day = branchOf(cast.calendar?.day_branch);
  return {
    ...hexagramRules(cast),
    lines: cast.lines.flatMap(line => lineRules(line, month, day)),
  };
}
