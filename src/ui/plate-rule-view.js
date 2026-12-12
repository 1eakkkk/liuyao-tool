import { evaluatePlateRules } from '../core/plate-rules.js';
import { setAccordion } from './disclosure.js';

const classic = 'https://www.shidianguji.com/book/XYXZSBY/chapter/';
const palaceChapter = classic + '1lzxsny7d9fk9';
// 1925 文明書局本。校本片段见 knowledge/classics/zsby-1925-s2/s4/s6/s7/s8。
const scan = 'https://upload.wikimedia.org/wikipedia/commons/4/42/NLC416-12jh005345-45344_%E5%A2%9E%E5%88%AA%E5%8D%9C%E6%98%93.pdf#page=';
const samePosition = '夫變出之爻能生尅沖合本位之動爻不能生尅他爻。';
const chapters = {
  combinations: ['六合章', classic + '1lzxsnhrjeo0q'],
  clashes: ['六冲章', classic + '1lzxsnhrjf0nu'],
  palaces: ['归魂游魂章', palaceChapter],
  echoes: ['反伏章', classic + '1lzxsnhvbu2oq'],
  advance: ['进神退神章', scan + '116'],
  change: ['动变生克冲合章', scan + '58'],
  month: ['月破章', scan + '104'],
  day: ['日辰章', scan + '67'],
  hidden: ['飞伏神章', classic + '1lzxsny7d9s7d'],
  hiddenScan: ['飞伏神章', scan + '110'],
};
const definitions = {
  'six-combinations': ['六合卦', 'combinations', 'accent', '三对爻都相合，传统上用来观察相聚、维系或彼此牵住的情形。',
    '内外六爻自相和合是也，不动亦是。'],
  'six-clashes': ['六冲卦', 'clashes', 'sand', '三对爻都相冲，传统上常把它作为变动、冲开或分散的线索。',
    '冲者，散也。'],
  wandering: ['游魂卦', 'palaces', 'accent', '传统上用它参考迁移、走动或变化较多的情形，仍需结合所问。',
    '心无定向，迁改不常'],
  returning: ['归魂卦', 'palaces', 'accent', '传统上借它观察回归、收束或留在原处的情形，仍需结合所问。',
    '归魂卦者，乃各宫第八卦'],
  echo: ['伏吟', 'echoes', 'sand', '卦画虽变，纳支仍如原样。传统上常把它视作事情动了却一时难以推进的线索。',
    '动如不动，焦恼呻吟。'],
  'branch-reversal': ['纳甲反吟', 'echoes', 'sand', '这一组地支变到原来的对冲位置。传统上常用来参考往返或反复。',
    '外卦反吟，去之而复反也。'],
  'body-reversal': ['卦体反吟', 'echoes', 'sand', '这是《反伏章》所述的乾坤卦体互变一例，传统上常用来参考反复。',
    '如乾变坤是也'],
  advance: ['进神', 'advance', 'accent', '传统上把它看作该爻力量趋进的线索，具体作用要结合该爻在所问之事中的角色。',
    '進神者。出化而前進也。'],
  retreat: ['退神', 'advance', 'sand', '传统上把它看作该爻力量趋退的线索，具体作用要结合该爻在所问之事中的角色。',
    '退神者。由此而漸退也'],
  'return-generate': ['回头生', 'change', 'accent', '变爻反过来生扶本爻，传统上用来参考原来这一爻得助的情况。',
    samePosition],
  'return-control': ['回头克', 'change', 'terra', '变爻反过来克制本爻，传统上用来参考原来这一爻受牵制的情况。',
    samePosition],
  'return-combine': ['回头合', 'change', 'accent', '变爻的地支与本位动爻的地支六合。是否有助于所问之事，还要结合其他条件。',
    samePosition],
  'return-clash': ['回头冲', 'change', 'sand', '变爻的地支与本位动爻的地支六冲。具体影响还要结合本爻旺衰和其他生扶。',
    samePosition],
  'month-clash': ['月破', 'month', 'terra', '传统上把月建的冲视为这一爻当月受影响的线索，仍需结合其他生扶。',
    '月建沖之爲月破逐月之破日是也。'],
  'day-clash': ['日冲', 'day', 'sand', '日辰和爻的地支相冲，具体作用还要结合动静及其他生扶。',
    '沖旺相之靜爻卽爲暗動。沖衰弱之靜爻則爲日破。'],
  'fly-generates': ['飞生伏', 'hiddenScan', 'accent', '明面上的爻生扶下方伏神，传统上把它视作伏神得到帮助的一个条件。',
    '伏神得飛神生者。三也。'],
  'hidden-generates': ['伏生飞', 'hidden', 'accent', '伏神生扶明面上的爻，传统上用来参考伏神的力量向明爻流转。',
    '伏去生飞名泄气'],
  'fly-controls': ['飞克伏', 'hidden', 'terra', '明面上的爻克制下方伏神，传统上视作伏神受制的一个条件。',
    '此乃飞来克伏，谓之飞克。'],
  'hidden-controls': ['伏克飞', 'hiddenScan', 'terra', '伏神克制明面上的爻。实际作用还要结合双方旺衰和其他关系。',
    '伏神得遇日月動爻沖尅飛神者五也。', '参照飞神受克'],
  'fly-hidden-equal': ['飞伏比和', 'day', 'accent', '明面上的爻和伏神同属一种五行，传统上可参考同类相助的可能。',
    '同類者比之、扶之。', '参照同类相扶'],
};

export function plateRuleName(code) {
  return definitions[code][0];
}

function describe(fact) {
  const { code, name, palace, position, original, changed } = fact;
  const line = `第 ${position} 爻`;
  if (fact.pairs) {
    const pairs = fact.pairs.map(([a, b], i) => `${i + 1}、${i + 4} 爻${a}${b}`).join('、');
    return `${name}中，${pairs}，三组对应地支全部${code === 'six-combinations' ? '相合' : '相冲'}。`;
  }
  if (code === 'wandering' || code === 'returning') {
    return `${name}是${palace}的第${code === 'wandering' ? '七' : '八'}卦。`;
  }
  if (fact.halves) {
    return fact.halves.map(({ side, before, after }) =>
      `${side}纳支由${before.join('、')}变为${after.join('、')}，三组对应地支${code === 'echo' ? '相同' : '相冲'}。`
    ).join('');
  }
  if (code === 'body-reversal') return `${fact.from}变为${fact.to}，六爻阴阳全部互换。`;
  if (code === 'month-clash') return `${line}${original}与${fact.month}月建相冲。`;
  if (code === 'day-clash') {
    const state = fact.moving ? '；本爻已动' : fact.strength ? `；本爻为静爻，月令为${fact.strength}` : '';
    return `${line}${original}与${fact.day}日辰相冲${state}。`;
  }
  if (code === 'advance' || code === 'retreat') {
    return `${line}${original}动变${changed}，属化${definitions[code][0]}。`;
  }
  if (code === 'return-combine' || code === 'return-clash') {
    return `${line}由${original}变为${changed}，变支与本位原支${code === 'return-combine' ? '六合' : '六冲'}，属${definitions[code][0]}。`;
  }
  if (code === 'return-generate' || code === 'return-control') {
    return `${line}由${original}变为${changed}，变爻${fact.changedElement}${code === 'return-generate' ? '生' : '克'}本爻${fact.element}。`;
  }
  return `${line}的飞神为${original}，伏神为${fact.hidden}，属${definitions[code][0]}。`;
}

export function plateRulePromptNotes(cast) {
  const { primary, changed, transition, lines } = evaluatePlateRules(cast);
  const groups = [['本卦', primary], ['变卦', changed], ['动变', transition], ['逐爻', lines]];
  const facts = groups.flatMap(([label, entries]) => entries.map(fact => `${label} · ${describe(fact)}`));
  const sources = new Set(['day', 'change', ...groups.flatMap(([, entries]) => entries.map(fact => definitions[fact.code][1]))]);
  return [
    '【断卦方法与古籍参考】',
    '按火珠林八宫纳甲法，以程序排盘为底稿。先结合所问确定取用，再看世应、日月旺衰、动变及飞伏；把盘面事实与推演分开。',
    ...(facts.length ? ['本盘规则标注（程序已核对）：', ...facts] : []),
    '可追溯章节（引用原文须核对章节，不确定时写作方法概述）：',
    ...[...sources].map(key => {
      const [chapter, url] = chapters[key];
      return `《增删卜易》· ${chapter} ${url}`;
    }),
  ].join('\n');
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

let panelSequence = 0;
const keyboardScopes = new WeakMap();

export function mountPlateRules(cast, { root, summary, lines }) {
  keyboardScopes.get(root)?.abort();
  const facts = evaluatePlateRules(cast);
  const blocks = [
    [summary, '卦象格局', [['本卦', facts.primary], ['变卦', facts.changed], ['动变', facts.transition]]],
    [lines, '逐爻规则', Array.from({ length: 6 }, (_, index) => {
      const position = 6 - index;
      return [`第 ${position} 爻`, facts.lines.filter(fact => fact.position === position)];
    })],
  ];
  if (!blocks.some(([, , groups]) => groups.some(([, rules]) => rules.length))) return;

  const expand = element('div', 'accordion-expand plate-rule-expander');
  const inner = element('div', 'accordion-inner');
  const panel = element('div', 'plate-rule-explainer');
  panel.id = `plate-rule-explainer-${++panelSequence}`;
  panel.setAttribute('role', 'region');
  const heading = element('strong');
  heading.id = `${panel.id}-heading`;
  panel.setAttribute('aria-labelledby', heading.id);
  const close = element('button', 'plate-rule-close', '收起');
  close.type = 'button';
  close.setAttribute('aria-label', '收起规则释义');
  const header = element('div', 'plate-rule-explainer-head');
  header.append(heading, close);
  const evidence = element('p', 'plate-rule-fact');
  const meaning = element('p', 'plate-rule-meaning');
  const copy = element('div', 'plate-rule-copy');
  copy.setAttribute('aria-live', 'polite');
  copy.append(evidence, meaning);
  const excerpt = element('blockquote', 'plate-rule-excerpt');
  const excerptLabel = element('span', 'plate-rule-excerpt-label');
  const quotation = element('p');
  excerpt.append(excerptLabel, quotation);
  const source = element('a', 'plate-rule-source');
  source.target = '_blank';
  source.rel = 'noopener noreferrer';
  panel.append(header, copy, excerpt, source);
  inner.append(panel);
  expand.append(inner);
  setAccordion(expand, false);
  let active = null;

  function dismiss() {
    const button = active;
    active = null;
    button.setAttribute('aria-expanded', 'false');
    setAccordion(expand, false);
    button.focus();
  }

  close.addEventListener('click', dismiss);
  const keyboard = new AbortController();
  keyboardScopes.set(root, keyboard);
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !active?.isConnected) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  }, { signal: keyboard.signal });

  for (const [anchor, title, groups] of blocks) {
    const section = element('section', 'plate-rules');
    section.setAttribute('aria-label', title);
    for (const [groupLabel, rules] of groups) {
      if (!rules.length) continue;
      const row = element('div', 'plate-rule-row');
      row.append(element('span', 'plate-rule-group', groupLabel));
      for (const fact of rules) {
        const [label, chapter, tone, interpretation, originalText, referenceNote] = definitions[fact.code];
        const button = element('button', 'plate-rule-tag', label);
        button.type = 'button';
        button.dataset.plateRule = fact.code;
        button.dataset.tone = tone;
        button.setAttribute('aria-label', `${groupLabel} ${label}`);
        button.setAttribute('aria-controls', panel.id);
        button.setAttribute('aria-expanded', 'false');
        button.addEventListener('click', () => {
          if (active === button) return dismiss();
          active?.setAttribute('aria-expanded', 'false');
          const wasOpen = expand.classList.contains('open') && expand.previousElementSibling === row;
          if (!wasOpen) {
            setAccordion(expand, false);
            row.after(expand);
            expand.getBoundingClientRect();
          }
          active = button;
          heading.textContent = `${groupLabel} · ${label}`;
          evidence.textContent = describe(fact);
          meaning.textContent = fact.hint
            ? `按《增删卜易》的静爻取法，这个组合可参考${fact.hint}。实际作用还要结合其他生扶。`
            : interpretation;
          const [chapterTitle, url] = chapters[chapter];
          excerptLabel.textContent = referenceNote ? `原典参照 · ${referenceNote}` : '原典摘录';
          quotation.textContent = `「${originalText}」`;
          excerpt.cite = url;
          source.textContent = `《增删卜易》· ${chapterTitle}`;
          source.href = url;
          button.setAttribute('aria-expanded', 'true');
          if (!wasOpen) setAccordion(expand, true);
          // Safari can leave focus on the drawer after a tap.
          button.focus({ preventScroll: true });
        });
        row.append(button);
      }
      section.append(row);
    }
    if (!section.childElementCount) continue;
    if (!expand.parentElement) section.append(expand);
    anchor.after(section);
  }
}
