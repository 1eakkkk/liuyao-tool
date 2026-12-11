// Canonical domain, rule, structured-output, and storage type contracts for liuyao-tool.
// Replaces prose schema tables formerly in DATA_SCHEMA.md, RULE_SYSTEM.md, and STRUCTURED_OUTPUT.md.

export type YinYang = 'yin' | 'yang';
export type FiveElement = '金' | '木' | '水' | '火' | '土';
export type SixRelative = '父母' | '兄弟' | '子孙' | '妻财' | '官鬼';
export type SixSpirit = '青龙' | '朱雀' | '勾陈' | '腾蛇' | '白虎' | '玄武';
export type CastSource = 'manual' | 'physics' | 'system' | 'shared';

export interface CanonicalLineSubPart {
  ganzhi: string;
  branch: string | null;
  element: FiveElement | string;
  relative: SixRelative | string;
}

export interface CanonicalLineRelations {
  month_strength?: string;
  day_relation?: string;
  return_relation?: string;
  advance_retreat?: string;
  hidden_relation?: string;
}

export interface CanonicalCompatibility {
  presence: string[];
  extensions: Record<string, unknown>;
}

export interface CanonicalLine {
  position: 1 | 2 | 3 | 4 | 5 | 6;
  position_label?: string;
  yin_yang: YinYang;
  moving: boolean;
  ganzhi?: string;
  branch: string | null;
  element?: FiveElement | string;
  relative?: SixRelative | string;
  spirit?: SixSpirit | string;
  state_text?: string;
  is_shi?: boolean;
  is_ying?: boolean;
  is_kongwang?: boolean;
  changed: CanonicalLineSubPart | null;
  hidden: CanonicalLineSubPart | null;
  relations: CanonicalLineRelations;
  compatibility: CanonicalCompatibility;
}

export interface CanonicalCast {
  schema_version: '1.0';
  meta: {
    cast_id: string;
    created_at: string | null;
    source?: CastSource | string;
    coin_convention?: string;
  };
  question: {
    text: string;
    topic: null;
  };
  versions: {
    app: string;
    engine: string;
    prompt: string;
    legacy_rules?: string;
  };
  calendar: {
    day_ganzhi?: string;
    year_ganzhi?: string | null;
    month_ganzhi?: string | null;
    hour_ganzhi?: string | null;
    month_branch: string | null;
    day_branch: string | null;
    kongwang: string[];
    anchor?: {
      year?: number | null;
      month?: number | null;
      day?: number | null;
    };
  };
  hexagram: {
    primary: {
      name?: string;
      palace: string | null;
      lower_trigram: string | null;
      upper_trigram: string | null;
    };
    changed: { name?: string } | null;
    shi_line: number | null;
    ying_line: number | null;
  };
  display: {
    four_pillars_text?: string;
    kong_text?: string;
    date_text?: string;
    palace_text?: string;
    lower_upper_text?: string;
    day_kong_text?: string;
    overall_trend_text?: string;
  };
  lines: [
    CanonicalLine,
    CanonicalLine,
    CanonicalLine,
    CanonicalLine,
    CanonicalLine,
    CanonicalLine,
  ];
  compatibility: CanonicalCompatibility;
}

export interface LegacyLine {
  爻位?: string;
  六亲?: string;
  六神?: string;
  纳甲?: string;
  五行?: string;
  状态: string;
  是否动爻?: boolean;
  是否世爻?: boolean;
  是否应爻?: boolean;
  是否空亡?: boolean;
  变纳甲?: string;
  变五行?: string;
  变六亲?: string;
  伏神六亲?: string;
  伏神纳甲?: string;
  伏神五行?: string;
  月令?: string;
  日辰关系?: string;
  回头?: string;
  进退神?: string;
  伏神与飞神关系?: string;
  [key: string]: unknown;
}

export interface LegacyCast {
  canonical?: CanonicalCast;
  ganzhi?: string;
  yearGanzhi?: string | null;
  monthGanzhi?: string | null;
  hourGanzhi?: string | null;
  fourPillarsText?: string;
  kongText?: string;
  dateText?: string;
  palaceText?: string;
  lowerUpperText?: string;
  dayKongText?: string;
  guaName?: string;
  bianGuaName?: string | null;
  source?: string;
  rulesVersion?: string;
  coinConvention?: string;
  castAnchorY?: number | null;
  castAnchorM?: number | null;
  castAnchorD?: number | null;
  overallTrendText?: string;
  lines: LegacyLine[];
  [key: string]: unknown;
}

export type RuleOrigin = 'canonical_annotation' | 'shared_core_function' | 'derived_relation';
export type RuleSkipReason = 'insufficient_data' | 'invalid_data' | 'not_applicable' | 'conflicting_input';

export interface RuleActor {
  line: 1 | 2 | 3 | 4 | 5 | 6;
  component: 'primary' | 'changed' | 'hidden';
}

export interface RuleTarget {
  line: 1 | 2 | 3 | 4 | 5 | 6;
  component: 'primary' | 'hidden';
  related_line?: 1 | 2 | 3 | 4 | 5 | 6;
}

export interface RuleEvidence {
  path: string;
  value: string | number | boolean | null;
}

export interface RuleHit {
  rule_id: string;
  rule_version: '1.0.0';
  origin: RuleOrigin;
  target: RuleTarget;
  evidence: RuleEvidence[];
  result: {
    code: string;
    label: string;
    from?: RuleActor;
    to?: RuleActor;
  };
}

export interface SkippedRule {
  rule_id: string;
  target: {
    line: 1 | 2 | 3 | 4 | 5 | 6 | null;
    component: 'primary' | 'hidden';
    related_line?: 1 | 2 | 3 | 4 | 5 | 6 | null;
  };
  reason: RuleSkipReason;
  paths: string[];
}

export interface RuleResult {
  schema_version: '1.0';
  engine_version: '1.0.0';
  ruleset_version: 'r1';
  input_schema_version: '1.0';
  hits: RuleHit[];
  skipped: SkippedRule[];
  diagnostics: SkippedRule[];
}

export type StructuredDirection = 'favorable' | 'unfavorable' | 'mixed' | 'unclear';

export interface StructuredSelectionFactor {
  basis_ids: string[];
  interpretation: string;
}

export interface StructuredSelection2 {
  schema_version: 'structured-selection-2';
  context_id: string;
  answer: string;
  direction: StructuredDirection;
  main_choice: {
    target_id: string | 'none';
    reason: string;
  };
  factors: StructuredSelectionFactor[];
  background_usage: string[];
  timing_candidates: Array<{ candidate: string; basis_ids: string[]; reason: string }>;
  uncertainties: string[];
}

export interface CastQuota {
  remaining: number;
  retryAfterMs: number;
}

export interface HistoryTurn {
  role: 'user' | 'assistant';
  text: string;
  ts?: number | null;
}

export interface HistoryRecord {
  id: string | number;
  ts?: number | null;
  type?: 'ai' | 'prompt' | 'structured' | string;
  readingMode?: string;
  question?: string;
  text?: string;
  turns?: HistoryTurn[];
  cast?: LegacyCast | null;
  firstReading?: {
    status: string;
    contextId?: string | null;
    prompt?: string | null;
    outputFormat?: string | null;
    taskPolicyVersion?: number | null;
    judgmentPolicyVersion?: number | null;
    groundingPolicyVersion?: number | null;
  } | null;
  costYuan?: number | null;
  totalTokens?: number | null;
  externalOnly?: boolean;
  isPeak?: boolean;
  roleLabel?: string;
  styleLabel?: string;
  roleCustomText?: string;
  styleCustomText?: string;
  provider?: 'compatible';
  pinned?: boolean;
}

export interface JournalBackupEnvelope {
  kind: 'liuyao_journal_backup';
  version: 1;
  exportedAt: string;
  data: {
    history: HistoryRecord[];
    registrations: unknown[];
    feedback: unknown[];
  };
}

export interface StorageKeyMap {
  liuyao_interpret_history: HistoryRecord[];
  liuyao_active_conversation: Record<string, unknown> | null;
  liuyao_lifetime_stats: { cost: number; tokens: number };
  liuyao_cast_log: number[];
  liuyao_deepseek_api_key: string;
  liuyao_ai_provider_v1: string;
  liuyao_judgment_registrations_v1: string;
  liuyao_outcome_feedback_v1: string;
}
