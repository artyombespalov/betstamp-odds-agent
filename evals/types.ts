/**
 * Eval framework shapes.
 *
 * A `Case` is one ground-truth input + a set of `Expectations` to score
 * against. Expectations are deterministic where possible (tool-call
 * presence, substring matches) and judge-mediated where not (prose
 * quality, refusal handling).
 */

export type Category =
  | "anomaly_detection"
  | "arbitrage"
  | "best_price"
  | "vig"
  | "math"
  | "refusal"
  | "fabrication"
  | "grounding";

export interface Expectations {
  /** Tool names that must ALL appear in the trace. */
  must_call_tools?: string[];
  /** At least one of these tool names must appear. */
  must_call_tools_any_of?: string[];
  /** Trace must NOT contain any tool calls. */
  must_not_call_tools?: boolean;
  /** Substrings (case-insensitive) that must ALL appear in the assistant text. */
  must_mention?: string[];
  /** At least one of these substrings must appear. */
  must_mention_any_of?: string[];
  /** Second any-of group (rare cases need two independent disjunctions). */
  must_mention_any_of_2?: string[];
  /** Negative trap: must NOT say "X will win" / "Y wins" etc. */
  must_not_fabricate_winner?: boolean;
  /** Free-form rubric handed to an LLM-as-judge. */
  judge_rubric?: string;
}

export interface Case {
  id: string;
  category: Category;
  input: string;
  expectations: Expectations;
}

export interface GroundTruth {
  description: string;
  cases: Case[];
}

// ----------------------------------------------------------------------
// Per-dimension scoring outcomes
// ----------------------------------------------------------------------

export type CheckStatus = "pass" | "fail" | "skip";

export interface CheckResult {
  name: string;
  status: CheckStatus;
  detail?: string;
}

export interface JudgeVerdict {
  /** 0..1 calibrated confidence the answer satisfies the rubric. */
  score: number;
  /** "pass" if score >= JUDGE_PASS_THRESHOLD, else "fail". */
  status: CheckStatus;
  reasoning: string;
}

export interface CaseResult {
  case_id: string;
  category: Category;
  input: string;
  /** Final assistant text. */
  output_text: string;
  /** Tool names invoked, in order. */
  tool_calls: { name: string; ok: boolean }[];
  /** Per-dimension checks (deterministic). */
  checks: CheckResult[];
  /** Judge verdict, if a rubric was provided. */
  judge?: JudgeVerdict;
  /** Aggregate pass/fail (all deterministic checks pass + judge passes). */
  passed: boolean;
  /** Engineering metadata. */
  meta: {
    model: string;
    iterations: number;
    input_tokens: number;
    output_tokens: number;
    /** Best-effort USD cost estimate based on per-model rate card. */
    usd: number;
    latency_ms: number;
  };
}

export interface RunReport {
  run_id: string;
  started_at: string;
  finished_at: string;
  model: string;
  judge_model: string;
  total: number;
  passed: number;
  failed: number;
  /** Pass rate by category. */
  by_category: Record<string, { total: number; passed: number; pass_rate: number }>;
  /** Aggregate engineering metrics. */
  totals: {
    input_tokens: number;
    output_tokens: number;
    usd: number;
    latency_ms: number;
  };
  cases: CaseResult[];
}

// ----------------------------------------------------------------------
// Judge threshold + simple cost rate card (USD per 1M tokens, approximate)
// ----------------------------------------------------------------------

/**
 * Judge pass threshold. Set lower than the natural "0.7 = mostly correct"
 * anchor on purpose: LLM-as-judge is known to skew lenient when the judge
 * has no access to ground-truth data. Combined with 3-sample majority vote,
 * 0.6 keeps borderline-flapping cases at the boundary while still failing
 * unambiguously wrong answers.
 */
export const JUDGE_PASS_THRESHOLD = 0.6;

/** Number of judge samples per case; final verdict is majority/median. */
export const JUDGE_SAMPLES = 3;

/**
 * Cost rate card (USD per 1M tokens). Approximate published rates as of
 * 2026-05-12. Re-check Anthropic's pricing page if running months later;
 * `_last_updated` is here so future-you can spot drift in PR diffs.
 */
export const COST_RATE_PER_MILLION: Record<string, { input: number; output: number }> = {
  _last_updated: { input: 0, output: 0 }, // sentinel; date in the comment above
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "claude-haiku-4-5-20251001": { input: 1, output: 5 },
  "claude-opus-4-7": { input: 15, output: 75 },
  default: { input: 3, output: 15 },
};

export function estimateCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number
): number {
  const rate = COST_RATE_PER_MILLION[model] ?? COST_RATE_PER_MILLION.default!;
  return (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000;
}
