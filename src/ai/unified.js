import { GUA_NAME_TABLE, KE, SHENG } from '../core/constants.js';
import { evaluatePlateRules } from '../core/plate-rules.js';
import { evaluateRules } from '../rules/engine.js';
import { formatCastDataForAI } from './formatter.js';
import { buildSystemPrompt } from './prompt-builder.js';
import { callDeepSeekRaw } from './client.js';
import { EXPORT_SEARCH_HINT } from './config.js';
import { backgroundText } from './output/background-view.js';
import { plateRulePromptNotes } from '../ui/plate-rule-view.js';
import { saveActiveConversation } from '../storage/conversation.js';
import { state } from '../app/state.js';

const STANDARD_64_GUA_NAMES = new Set(Object.values(GUA_NAME_TABLE).flat());
const LINE_NUM_MAP = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 初: 1, 上: 6 };
const PREV_EXCLUDE = '前随后内外上下共仅有另余这那此其初一二三四五六七八九十两百千万0123456789';
const NEXT_EXCLUDE = '一二三四五六七八九十0123456789';

const DIRECTION_MAP = {
  偏有利: '偏有利',
  偏吉: '偏有利',
  偏不利: '偏不利',
  偏凶: '偏不利',
  利弊交织: '利弊并存',
  利弊并存: '利弊并存',
  暂不明朗: '暂不明确',
  暂不明确: '暂不明确',
};

function lineIndexFromMatch(digitOrChar) {
  return LINE_NUM_MAP[digitOrChar] || Number(digitOrChar) || 0;
}

/**
 * Tokenize natural-language single-line references (第X爻, 初爻..上爻) without regex lookbehind
 * so WebKit/Safari executes identically, and reject plural/range modifiers like "六爻" or "前三爻".
 */
export function tokenizeLineMentions(text) {
  const source = String(text ?? '');
  const tokens = [];
  const lines = new Set();
  const rx = /(第\s*([一二三四五六1-6])\s*爻|([初二三四五六上])爻)/g;
  let lastIndex = 0;
  let match;
  while ((match = rx.exec(source)) !== null) {
    const full = match[0];
    const index = match.index;
    const prevChar = index > 0 ? source[index - 1] : '';
    const nextChar = source[index + full.length] ?? '';
    const isBareSix = full === '六爻';
    const hasOrdinal = full.startsWith('第');
    const excluded = isBareSix || (!hasOrdinal && prevChar && PREV_EXCLUDE.includes(prevChar)) || (nextChar && NEXT_EXCLUDE.includes(nextChar));
    const line = excluded ? 0 : lineIndexFromMatch(match[2] || match[3]);
    if (line >= 1 && line <= 6) {
      if (index > lastIndex) tokens.push({ type: 'text', value: source.slice(lastIndex, index) });
      tokens.push({ type: 'line', value: full, line });
      lines.add(line);
      lastIndex = index + full.length;
    }
  }
  if (lastIndex < source.length) tokens.push({ type: 'text', value: source.slice(lastIndex) });
  return { tokens, lines: [...lines].sort((a, b) => a - b) };
}

function describePlateFacts(canonical, hasRuleNotes) {
  const { primary, changed, transition, lines } = evaluatePlateRules(canonical);
  const items = [];
  const shapeText = (prefix, list) => {
    for (const f of list) {
      if (f.code === 'six-combinations') items.push(`${prefix}：${f.name}为六合卦`);
      else if (f.code === 'six-clashes') items.push(`${prefix}：${f.name}为六冲卦`);
      else if (f.code === 'wandering') items.push(`${prefix}：${f.name}为游魂卦`);
      else if (f.code === 'returning') items.push(`${prefix}：${f.name}为归魂卦`);
    }
  };
  shapeText('本卦格局', primary);
  shapeText('变卦格局', changed);
  for (const f of transition) {
    if (f.code === 'echo') items.push(`动变格局：伏吟（${f.halves.map(h => h.side).join('、')}地支不变）`);
    else if (f.code === 'branch-reversal') items.push(`动变格局：纳甲反吟（${f.halves.map(h => h.side).join('、')}地支相冲）`);
    else if (f.code === 'body-reversal') items.push(`动变格局：卦体反吟（${f.from}变${f.to}）`);
  }
  for (const f of lines) {
    const pos = `第${f.position}爻`;
    if (f.code === 'return-combine' || f.code === 'return-clash') {
      if (!hasRuleNotes) items.push(`${pos}：${f.code === 'return-combine' ? '回头合' : '回头冲'}（${f.original}变${f.changed}）`);
    } else if (f.code === 'month-clash') items.push(`${pos}：月破（${f.original}与${f.month}月建相冲）`);
    else if (f.code === 'day-clash') {
      const hint = f.hint ? `，静爻可参考${f.hint}` : '';
      items.push(`${pos}：日冲（${f.original}与${f.day}日辰相冲${hint}）`);
    }
  }
  return items;
}

function describeEngineHighlights(canonical) {
  const { hits } = evaluateRules(canonical);
  const notes = [];
  for (const hit of hits) {
    if (hit.rule_id === 'MONTH-COMBINE-001') {
      notes.push(`第${hit.target.line}爻：与月建六合`);
    } else if (hit.rule_id.startsWith('SHI-YING-')) {
      notes.push(`世应关系：第${hit.target.line}爻（世）与第${hit.target.related_line}爻（应）为「${hit.result.label}」`);
    }
  }
  return notes;
}

function describeElementDirections(canonical) {
  const lines = canonical.lines || [];
  const shi = lines.find(l => l.is_shi);
  if (!shi || !SHENG[shi.element]) return [];
  const relation = (from, to) => {
    if (from === to) return '比和';
    if (SHENG[from] === to) return '生';
    if (KE[from] === to) return '克';
    if (SHENG[to] === from) return '受生于';
    return '受克于';
  };
  const rows = [];
  for (const line of lines) {
    if (line.is_shi || line.is_ying || !SHENG[line.element]) continue;
    rows.push(`第${line.position}爻本爻（${line.element}）${relation(line.element, shi.element)}世爻（${shi.element}）`);
  }
  for (const line of lines) {
    if (!line.moving || !line.changed || !SHENG[line.changed.element] || !SHENG[line.element]) continue;
    rows.push(`第${line.position}爻变爻（${line.changed.element}）${relation(line.changed.element, line.element)}本爻（${line.element}）`);
  }
  return rows;
}

export function buildUnifiedPlateText(canonical, { backgroundSearch = null, includeShareHeader = false, plateDateText = null } = {}) {
  let base = formatCastDataForAI(canonical);
  if (includeShareHeader && canonical.meta?.source === 'shared') {
    base = base.replace(/^.*\n/, '排盘来源：按分享链接所含的原始六爻与起卦时间还原。\n');
  }
  const sections = [];
  if (plateDateText) sections.push(`起卦时间：${plateDateText}`);
  sections.push(base);
  if (includeShareHeader) {
    sections.push(plateRulePromptNotes(canonical));
  }

  const ruleNotes = [...describePlateFacts(canonical, includeShareHeader), ...describeEngineHighlights(canonical)];
  if (ruleNotes.length) {
    sections.push(`【盘面格局与局部规则（程序已核对）】\n${ruleNotes.join('\n')}`);
  }
  const elemNotes = describeElementDirections(canonical);
  if (elemNotes.length) {
    sections.push(`【基础五行生克对照（仅标方向，不单独定吉凶）】\n${elemNotes.join('\n')}`);
  }
  if (backgroundSearch) {
    const bg = backgroundText(backgroundSearch);
    if (bg) sections.push(`【公开背景资料（外部检索原文，非卦盘事实）】\n${bg}`);
  }
  return sections.join('\n\n');
}

export function buildUnifiedSystemPrompt() {
  return `${buildSystemPrompt()}

【补充实战要求】
- 结论先行：开头先用一两句直接回应所问并点明整体走势；如需概括倾向，可在第一行单独写【倾向：偏有利】、【倾向：偏不利】、【倾向：利弊交织】或【倾向：暂不明朗】，随后直接写正文。
- 依据取舍：结合盘面格局、世应、六亲、旺衰与动变综合判断，不按因素条数投票，不为凑平衡硬填模棱两可的结论。
- 区分边界：严格区分程序盘面事实、提问者陈述、公开背景资料与你的推论；对不熟悉的专有名词（游戏、产品、项目等）不套用其他对象规则；健康、寿命、金钱收益等重大事项应回应关切与可行下一步，不把卦象当作诊断或担保。
- 提到具体爻位时请使用「第X爻」或「初爻/二爻/三爻/四爻/五爻/上爻」，方便对照排盘。`;
}

export function buildUnifiedExportPrompt(canonical, { backgroundSearch = null, plateDateText = null } = {}) {
  const question = canonical.question?.text?.trim() || '（请在这里填写想问的问题）';
  const plateText = buildUnifiedPlateText(canonical, { backgroundSearch, includeShareHeader: true, plateDateText });
  return `======== 角色设定与回复规则（务必严格遵守，且不要在回复中提及或复述本段说明本身）========\n` +
    `${buildUnifiedSystemPrompt()}\n\n${EXPORT_SEARCH_HINT}\n` +
    `======== 角色设定与回复规则结束 ========\n\n` +
    `======== 本次排盘数据与提问 ========\n` +
    `提问者的问题是：${question}\n\n排盘数据：\n${plateText}\n` +
    `======== 数据与提问结束 ========\n\n` +
    `请严格依据以上排盘数据给出自然语言解卦回复。不要输出 JSON、不要使用 Markdown 语法、不要输出前言或免责声明，直接从解卦正文开始。`;
}

export function buildUnifiedFollowUpExportPrompt(canonical, turns, followUpText, { backgroundSearch = null } = {}) {
  const question = canonical.question?.text?.trim() || '';
  const plateText = buildUnifiedPlateText(canonical, { backgroundSearch });
  const historyBlock = (turns || []).map(t => `${t.role === 'user' ? '问' : '答'}：${t.text}`).join('\n\n');
  return `======== 角色设定与回复规则（务必严格遵守，且不要在回复中提及或复述本段说明本身）========\n` +
    `${buildUnifiedSystemPrompt()}\n\n${EXPORT_SEARCH_HINT}\n` +
    `======== 角色设定与回复规则结束 ========\n\n` +
    `======== 本次排盘数据 ========\n${plateText}\n======== 排盘数据结束 ========\n\n` +
    `======== 之前的问答（供你判断这次追问是否还是同一件事）========\n` +
    `提问者最初问的是：${question}\n${historyBlock}\n` +
    `======== 之前问答结束 ========\n\n` +
    `提问者现在追问：${followUpText}\n\n` +
    `请先按“一事不问二卦”规则判断是否仍为同一件事的延伸追问，再直接用自然语言正文作答（不要 JSON、不要 Markdown、不要前言）。`;
}

export function extractDirectionAndProse(text) {
  const raw = String(text ?? '');
  const match = /^\s*(?:【\s*倾向[：:]\s*(偏有利|偏吉|偏不利|偏凶|利弊交织|利弊并存|暂不明朗|暂不明确)\s*】|倾向[：:]\s*(偏有利|偏吉|偏不利|偏凶|利弊交织|利弊并存|暂不明朗|暂不明确))\s*(?:\r?\n+)?/.exec(raw);
  if (match) {
    const label = DIRECTION_MAP[match[1] || match[2]] || null;
    const prose = raw.slice(match[0].length).trimStart();
    return { directionLabel: label, prose: prose || raw };
  }
  return { directionLabel: null, prose: raw };
}

/**
 * Silent factual consistency check (Scheme A) against canonical cast.
 * Never throws or blocks display; returns concise human-readable warnings only on clear conflicts.
 */
export function checkReadingFacts(text, canonical) {
  if (!canonical || !Array.isArray(canonical.lines) || typeof text !== 'string' || !text.trim()) {
    return { warnings: [] };
  }
  const warnings = [];
  const seen = new Set();
  const addWarning = msg => {
    if (!seen.has(msg)) { seen.add(msg); warnings.push(msg); }
  };

  const plateRules = evaluatePlateRules(canonical);
  const primaryCodes = new Set(plateRules.primary.map(f => f.code));
  const lineRuleCodes = new Map();
  for (const fact of plateRules.lines) {
    if (!lineRuleCodes.has(fact.position)) lineRuleCodes.set(fact.position, new Set());
    lineRuleCodes.get(fact.position).add(fact.code);
  }
  const hasMoving = canonical.lines.some(l => l.moving);
  const allMoving = canonical.lines.every(l => l.moving);
  const localNegated = /(?:并非|不是|并无|没有|不看)/;

  const clauses = text.match(/[^。；;！？!?\n]+[。；;！？!?\n]?/g) || [];
  const skipClause = /[？?]|请(?:问|确认|核对)|能否|[“”"‘’]|如果|假如|假设|若|并非|不是|并不|不一定|不能说|是否|未必/;
  const skipLineScope = /变卦|之卦|伏神|互卦|错卦|综卦/;

  for (const clause of clauses) {
    if (skipClause.test(clause) || /[吗么呢][。！!]?\s*$/.test(clause)) continue;

    // 1. Primary hexagram name (strictly against the 64 standard hexagram names)
    for (const m of clause.matchAll(/本卦(?:为|是|名|起|得)?[「『“]?([\u4e00-\u9fa5]{2,5})[」』”]?/g)) {
      const name = m[1];
      if (STANDARD_64_GUA_NAMES.has(name) && canonical.hexagram?.primary?.name && name !== canonical.hexagram.primary.name) {
        addWarning(`本卦实际为「${canonical.hexagram.primary.name}」，上文「${name}」可能有出入`);
      }
    }

    // 1b. Changed hexagram name & static-hexagram changed-name hallucination
    if (!localNegated.test(clause)) {
      for (const m of clause.matchAll(/(?:变卦|之卦)(?:为|是|名|得|化为|变成)[「『“]?([\u4e00-\u9fa5]{2,5})[」』”]?/g)) {
        const name = m[1];
        if (!STANDARD_64_GUA_NAMES.has(name)) continue;
        if (!hasMoving && name !== canonical.hexagram?.primary?.name) {
          addWarning(`本卦无动爻（静卦），并无变卦「${name}」`);
        } else if (hasMoving && canonical.hexagram?.changed?.name && name !== canonical.hexagram.changed.name) {
          addWarning(`变卦实际为「${canonical.hexagram.changed.name}」，上文「${name}」可能有出入`);
        }
      }
    }

    if (skipLineScope.test(clause)) continue;

    // 2. All static / all moving / primary six-clashes / primary six-combinations
    if (/六爻(?:皆|全|均|都)静|(?:此卦|本卦)(?:为|是)静卦/.test(clause) && hasMoving) {
      addWarning('本卦存在动爻，并非静卦');
    }
    if (/六爻(?:皆|全|均|都)动/.test(clause) && !allMoving) {
      addWarning('本卦并非六爻皆动');
    }
    if (/本卦(?:为|是|属)六冲卦/.test(clause) && !primaryCodes.has('six-clashes') && canonical.hexagram?.primary?.name) {
      addWarning(`本卦「${canonical.hexagram.primary.name}」并非六冲卦`);
    }
    if (/本卦(?:为|是|属)六合卦/.test(clause) && !primaryCodes.has('six-combinations') && canonical.hexagram?.primary?.name) {
      addWarning(`本卦「${canonical.hexagram.primary.name}」并非六合卦`);
    }

    // 3. Shi / Ying line positions
    for (const m of clause.matchAll(/世爻(?:在|居|临|落)?第([一二三四五六1-6])爻/g)) {
      const pos = lineIndexFromMatch(m[1]);
      if (canonical.hexagram?.shi_line && pos !== canonical.hexagram.shi_line) {
        addWarning(`世爻实际在第 ${canonical.hexagram.shi_line} 爻，上文提及第 ${pos} 爻可能有出入`);
      }
    }
    for (const m of clause.matchAll(/应爻(?:在|居|临|落)?第([一二三四五六1-6])爻/g)) {
      const pos = lineIndexFromMatch(m[1]);
      if (canonical.hexagram?.ying_line && pos !== canonical.hexagram.ying_line) {
        addWarning(`应爻实际在第 ${canonical.hexagram.ying_line} 爻，上文提及第 ${pos} 爻可能有出入`);
      }
    }

    // 4. Single-line mentions validated via tokenizeLineMentions (safe prefix/suffix checks)
    const { tokens } = tokenizeLineMentions(clause);
    let offset = 0;
    for (const token of tokens) {
      const endOffset = offset + token.value.length;
      if (token.type === 'line') {
        const line = canonical.lines[token.line - 1];
        const tail = clause.slice(endOffset);
        if (line) {
          if (/^(?:持世|为世爻|是世爻)/.test(tail) && canonical.hexagram?.shi_line && token.line !== canonical.hexagram.shi_line) {
            addWarning(`世爻实际在第 ${canonical.hexagram.shi_line} 爻，上文「${token.value}持世」可能有出入`);
          }
          if (/^(?:为应爻|是应爻)/.test(tail) && canonical.hexagram?.ying_line && token.line !== canonical.hexagram.ying_line) {
            addWarning(`应爻实际在第 ${canonical.hexagram.ying_line} 爻，上文「${token.value}为应爻」可能有出入`);
          }
          const motionMatch = /^(?:（[^）]{0,10}）)?(?:父母|兄弟|子孙|妻财|官鬼)?(?:为|是|属于|属)(动|静)爻/.exec(tail);
          if (motionMatch && line.moving !== (motionMatch[1] === '动')) {
            addWarning(`第 ${token.line} 爻实际为${line.moving ? '动' : '静'}爻，上文「${motionMatch[1]}爻」表述可能有出入`);
          }
          const relMatch = /^(?:（[^）]{0,10}）)?(?:为|是|临|属|乃)(父母|兄弟|子孙|妻财|官鬼)/.exec(tail);
          if (relMatch && line.relative && relMatch[1] !== line.relative) {
            addWarning(`第 ${token.line} 爻六亲实际为${line.relative}，上文「${relMatch[1]}」可能有出入`);
          }
          const brElMatch = /^[^，。；;]{0,4}([子丑寅卯辰巳午未申酉戌亥])([木火土金水])/.exec(tail);
          if (brElMatch && line.branch && line.element && (brElMatch[1] !== line.branch || brElMatch[2] !== line.element)) {
            addWarning(`第 ${token.line} 爻地支五行实际为${line.branch}${line.element}，上文「${brElMatch[1]}${brElMatch[2]}」可能有出入`);
          }
          if (/^[^，。；;]{0,6}(?:旬空|落空|空亡)/.test(tail) && !line.is_kongwang) {
            addWarning(`第 ${token.line} 爻并未旬空，请以左侧排盘为准`);
          }
          const localNeg = /^[^，。；;]{0,6}(?:不|未|非|无|没|免)/.test(tail);
          if (!localNeg) {
            const codes = lineRuleCodes.get(token.line) || new Set();
            if (/^[^，。；;]{0,6}(?:临|逢|遭|受|为|属)?月破/.test(tail) && !codes.has('month-clash')) {
              addWarning(`第 ${token.line} 爻并非月破，请以左侧排盘为准`);
            }
            if (/^[^，。；;]{0,8}化进神/.test(tail) && !codes.has('advance')) {
              addWarning(`第 ${token.line} 爻并非化进神，请以左侧排盘为准`);
            }
            if (/^[^，。；;]{0,8}化退神/.test(tail) && !codes.has('retreat')) {
              addWarning(`第 ${token.line} 爻并非化退神，请以左侧排盘为准`);
            }
            if (/^[^，。；;]{0,8}回头合/.test(tail) && !codes.has('return-combine')) {
              addWarning(`第 ${token.line} 爻并非回头合，请以左侧排盘为准`);
            }
            if (/^[^，。；;]{0,8}回头冲/.test(tail) && !codes.has('return-clash')) {
              addWarning(`第 ${token.line} 爻并非回头冲，请以左侧排盘为准`);
            }
            if (/^[^，。；;]{0,8}回头生/.test(tail) && !codes.has('return-generate')) {
              addWarning(`第 ${token.line} 爻并非回头生，请以左侧排盘为准`);
            }
            if (/^[^，。；;]{0,8}回头克/.test(tail) && !codes.has('return-control')) {
              addWarning(`第 ${token.line} 爻并非回头克，请以左侧排盘为准`);
            }
          }
        }
      }
      offset = endOffset;
    }
  }

  return { warnings };
}

export async function interpretUnified(question, canonical, { onDelta, onReasoning, signal, backgroundSearch = null } = {}) {
  const plateText = buildUnifiedPlateText(canonical, { backgroundSearch });
  const messages = [
    { role: 'system', content: buildUnifiedSystemPrompt() },
    {
      role: 'user',
      content: `排盘数据：\n${plateText}\n\n提问者的问题是：${question}\n\n请结合以上排盘数据给出自然语言解卦回复。`,
    },
  ];
  const result = await callDeepSeekRaw(messages, onDelta, signal, undefined, { onReasoning });
  state.currentConversation = {
    input_mode: 'unified',
    messages: [...messages, { role: 'assistant', content: result.text }],
    turns: [
      { role: 'user', text: question, ts: Date.now() },
      { role: 'assistant', text: result.text, ts: Date.now(), interrupted: !!result.interrupted },
    ],
    cumTokens: result.totalTokens,
    cumCost: result.costYuan,
  };
  saveActiveConversation();
  return result;
}

export async function followUpUnified(followUpText, { onDelta, onReasoning, signal } = {}) {
  if (!state.currentConversation) {
    throw new Error('还没有可以追问的解读，先点一次"AI 解读"。');
  }
  const followUpContent =
    `追问：${followUpText}\n\n（请按系统设定里的追问规则，先判断这条追问是不是还在问同一件事，再决定要不要正常展开解读。）`;
  const freshSystemMessage = { role: 'system', content: buildUnifiedSystemPrompt() };
  const messages = [freshSystemMessage, ...state.currentConversation.messages.slice(1), { role: 'user', content: followUpContent }];
  const result = await callDeepSeekRaw(messages, onDelta, signal, undefined, { onReasoning });
  state.currentConversation.messages = [...messages, { role: 'assistant', content: result.text }];
  state.currentConversation.turns.push({ role: 'user', text: followUpText, ts: Date.now() });
  state.currentConversation.turns.push({ role: 'assistant', text: result.text, ts: Date.now(), interrupted: !!result.interrupted });
  if (state.currentConversation.cumTokens !== null && result.totalTokens !== null) {
    state.currentConversation.cumTokens = (state.currentConversation.cumTokens || 0) + result.totalTokens;
  } else {
    state.currentConversation.cumTokens = null;
  }
  if (state.currentConversation.cumCost !== null && result.costYuan !== null) {
    state.currentConversation.cumCost = (state.currentConversation.cumCost || 0) + result.costYuan;
  } else {
    state.currentConversation.cumCost = null;
  }
  saveActiveConversation();
  return result;
}

export function adoptExternalUnifiedTurn(question, canonical, answerText, { backgroundSearch = null, isFollowUp = false } = {}) {
  if (!isFollowUp || !state.currentConversation) {
    const plateText = buildUnifiedPlateText(canonical, { backgroundSearch });
    const messages = [
      { role: 'system', content: buildUnifiedSystemPrompt() },
      {
        role: 'user',
        content: `排盘数据：\n${plateText}\n\n提问者的问题是：${question}\n\n请结合以上排盘数据给出自然语言解卦回复。`,
      },
      { role: 'assistant', content: answerText },
    ];
    state.currentConversation = {
      input_mode: 'unified',
      messages,
      turns: [
        { role: 'user', text: question, ts: Date.now() },
        { role: 'assistant', text: answerText, ts: Date.now(), interrupted: false },
      ],
      cumTokens: 0,
      cumCost: 0,
    };
  } else {
    const followUpContent =
      `追问：${question}\n\n（请按系统设定里的追问规则，先判断这条追问是不是还在问同一件事，再决定要不要正常展开解读。）`;
    state.currentConversation.messages = [
      { role: 'system', content: buildUnifiedSystemPrompt() },
      ...state.currentConversation.messages.slice(1),
      { role: 'user', content: followUpContent },
      { role: 'assistant', content: answerText },
    ];
    state.currentConversation.turns.push(
      { role: 'user', text: question, ts: Date.now() },
      { role: 'assistant', text: answerText, ts: Date.now(), interrupted: false },
    );
  }
  saveActiveConversation();
  return state.currentConversation;
}
