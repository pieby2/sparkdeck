export type CardFormat = 'trivia' | 'myth_fact' | 'scramble' | 'order' | 'logic_grid';

export interface DomainInfo {
  id: string;
  label: string;
  emoji: string;
  color: string;
}

export interface BaseCard {
  id: string;
  domain: string;
  format: CardFormat;
  difficulty: number;
  prompt: string;
  explanation: string;
  source: string;
  sourceUrl?: string;
  tags?: string[];
  origin?: 'seed' | 'procedural' | 'wikipedia' | 'llm';
}

export interface TriviaCard extends BaseCard {
  format: 'trivia';
  options: string[];
  answerIndex: number;
}

export interface MythFactCard extends BaseCard {
  format: 'myth_fact';
  isFact: boolean;
}

export interface ScrambleCard extends BaseCard {
  format: 'scramble';
  answer: string;
  hint: string;
}

export interface OrderCard extends BaseCard {
  format: 'order';
  items: string[];
}

export interface LogicGridCard extends BaseCard {
  format: 'logic_grid';
  gridSize: 3 | 4;
  scrambleMoves: number;
  initialBoard: number[];
}

export type SparkCard = TriviaCard | MythFactCard | ScrambleCard | OrderCard | LogicGridCard;

export interface VerificationOutcome {
  passed: boolean;
  repaired: boolean;
  card: SparkCard;
  reasons: string[];
  lengthRatio: number;
}

export interface RejectLogEntry {
  id: string;
  format: string;
  reasons: string[];
}

export interface PipelineTrace {
  mode: 'instant' | 'wikipedia' | 'llm';
  providerLabel: string;
  timestamp: string;
  latencyMs: number;
  stage1Interests: string[];
  stage1CustomTopic: string;
  stage1AvoidCount: number;
  stage1TargetElo: number;
  stage2Candidates: number;
  stage3Verified: number;
  stage3Repaired: number;
  stage3Rejected: number;
  stage3RejectLog: RejectLogEntry[];
  stage3DedupDropped: number;
  stage4Selected: number;
  stage4Formats: CardFormat[];
  stage4Domains: string[];
  note?: string;
}

export interface TelemetryEvent {
  cardId: string;
  domain: string;
  format: CardFormat;
  difficulty: number;
  correct: boolean;
  responseMs: number;
  eloBefore: number;
  eloAfter: number;
  origin: string;
  timestamp: string;
}

export interface LLMSettings {
  provider: 'gemini' | 'groq' | 'openai';
  apiKey: string;
  useWikipediaForCustom: boolean;
  soundEnabled: boolean;
}

export interface EvalResults {
  benchmark_kind: string;
  llm_live_eval_note: string;
  corpus: {
    total_cards: number;
    domains: number;
    seed_verified_pass: number;
    seed_verified_failures: Array<{ id: string; reasons: string[] }>;
    by_domain: Record<string, number>;
    by_format: Record<string, number>;
  };
  feed_ablation: {
    sessions: number;
    cards_per_session: number;
    total_impressions: number;
    profiles: string[];
    baseline_v1: Record<string, number>;
    sparkdeck_v2: Record<string, number>;
  };
  elo_adaptation: {
    learners: number;
    turns_per_learner: number;
    total_turns: number;
    fixed_flow_zone_hit_rate: number;
    adaptive_flow_zone_hit_rate: number;
    mean_elo_trajectory: Record<string, number[]>;
  };
  verifier_gate: {
    total_fixtures: number;
    defect_fixtures: number;
    clean_controls: number;
    tp: number;
    fp: number;
    tn: number;
    fn: number;
    precision: number;
    recall: number;
    f1: number;
    false_positives: string[];
    false_negatives: string[];
    per_class: Record<string, { total: number; caught: number; passed: number }>;
    auto_repair_zw_test: { passed: number; total: number };
  };
  latency_ms_per_10_card_feed: {
    runs: number;
    p50: number;
    p95: number;
    p99: number;
    mean: number;
  };
  known_limitations: string[];
}
