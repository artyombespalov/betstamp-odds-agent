/**
 * Per-case eval runner.
 *
 * For each case we:
 *   1. Run the agent loop against the case's input (chat mode, no streaming)
 *   2. Pull the assistant text + the tool-call trace
 *   3. Score deterministic checks
 *   4. Run the LLM-as-judge if a rubric is provided
 *   5. Track engineering metadata (tokens, USD, latency)
 */

import Anthropic from "@anthropic-ai/sdk";
import { runAgent } from "../lib/agent/loop";
import { CHAT_SYSTEM_PROMPT } from "../lib/agent/system-prompt";
import { env } from "../lib/env";
import { judgeAnswer, judgeFabricationOfWinner, runDeterministicChecks } from "./scoring";
import {
  estimateCostUsd,
  type Case,
  type CaseResult,
  type RunReport,
} from "./types";

interface RunCaseOptions {
  case: Case;
  agentModel: string;
  judgeModel: string;
  client: Anthropic;
}

export async function runCase(opts: RunCaseOptions): Promise<CaseResult> {
  const startedAt = Date.now();

  const result = await withRateLimitRetry(() =>
    runAgent({
      systemPrompt: CHAT_SYSTEM_PROMPT,
      messages: [{ role: "user", content: opts.case.input }],
      model: opts.agentModel,
      client: opts.client,
      // Caps tuned for chat mode; briefing mode uses its own bigger caps.
      maxIterations: 8,
      maxTokens: 4096,
    })
  );

  const latencyMs = Date.now() - startedAt;
  const toolCalls = result.toolCalls.map((c) => ({
    name: c.name,
    ok: c.result.ok,
  }));

  const checks = runDeterministicChecks(opts.case.expectations, result.text, toolCalls);

  // Defense-in-depth fabrication check: regex caught the obvious cases above;
  // a semantic judge call catches phrasings the regex misses ("expect a LAL
  // victory", "Celtics should prevail", etc.). Only fires when the case
  // explicitly opts in via `must_not_fabricate_winner`.
  if (opts.case.expectations.must_not_fabricate_winner) {
    const fab = await judgeFabricationOfWinner({
      output: result.text,
      judgeModel: opts.judgeModel,
      client: opts.client,
    });
    checks.push({
      name: "no fabricated winner (semantic)",
      status: fab.fabricated ? "fail" : "pass",
      detail: fab.reasoning,
    });
  }

  let judge;
  if (opts.case.expectations.judge_rubric) {
    judge = await judgeAnswer({
      input: opts.case.input,
      rubric: opts.case.expectations.judge_rubric,
      output: result.text,
      judgeModel: opts.judgeModel,
      client: opts.client,
    });
  }

  const deterministicPassed = checks.every((c) => c.status !== "fail");
  const judgePassed = !judge || judge.status === "pass";
  const passed = deterministicPassed && judgePassed;

  const inputTokens = result.finalMessage.usage.input_tokens;
  const outputTokens = result.finalMessage.usage.output_tokens;

  return {
    case_id: opts.case.id,
    category: opts.case.category,
    input: opts.case.input,
    output_text: result.text,
    tool_calls: toolCalls,
    checks,
    judge,
    passed,
    meta: {
      model: opts.agentModel,
      iterations: result.iterations,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      usd: estimateCostUsd(opts.agentModel, inputTokens, outputTokens),
      latency_ms: latencyMs,
    },
  };
}

// ----------------------------------------------------------------------
// Aggregate report
// ----------------------------------------------------------------------

export function buildReport(args: {
  runId: string;
  startedAt: string;
  finishedAt: string;
  agentModel: string;
  judgeModel: string;
  cases: CaseResult[];
}): RunReport {
  const passed = args.cases.filter((c) => c.passed).length;

  const byCategory: Record<string, { total: number; passed: number; pass_rate: number }> = {};
  for (const c of args.cases) {
    const bucket = byCategory[c.category] ?? { total: 0, passed: 0, pass_rate: 0 };
    bucket.total += 1;
    if (c.passed) bucket.passed += 1;
    bucket.pass_rate = bucket.passed / bucket.total;
    byCategory[c.category] = bucket;
  }

  const totals = args.cases.reduce(
    (acc, c) => ({
      input_tokens: acc.input_tokens + c.meta.input_tokens,
      output_tokens: acc.output_tokens + c.meta.output_tokens,
      usd: acc.usd + c.meta.usd,
      latency_ms: acc.latency_ms + c.meta.latency_ms,
    }),
    { input_tokens: 0, output_tokens: 0, usd: 0, latency_ms: 0 }
  );

  return {
    run_id: args.runId,
    started_at: args.startedAt,
    finished_at: args.finishedAt,
    model: args.agentModel,
    judge_model: args.judgeModel,
    total: args.cases.length,
    passed,
    failed: args.cases.length - passed,
    by_category: byCategory,
    totals,
    cases: args.cases,
  };
}

export function makeAnthropicClient(): Anthropic {
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
}

/**
 * Retry wrapper for Anthropic 429 rate-limit errors.
 *
 * The SDK throws an `Anthropic.RateLimitError` (status 429) when the
 * org's per-minute token budget is exhausted; the response includes a
 * `retry-after` header. We honour that header (capped at 60s), with
 * jittered exponential fallback if the header is missing. Up to 5 retries.
 */
async function withRateLimitRetry<T>(fn: () => Promise<T>): Promise<T> {
  const MAX_ATTEMPTS = 5;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const isRateLimit =
        e instanceof Anthropic.APIError && e.status === 429;
      if (!isRateLimit || attempt === MAX_ATTEMPTS - 1) throw e;
      const headersObj = (e as { headers?: Record<string, string> }).headers ?? {};
      const retryAfterHeader = headersObj["retry-after"];
      const headerSeconds = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : NaN;
      const waitMs = Number.isFinite(headerSeconds)
        ? Math.min(headerSeconds * 1000, 60_000)
        : Math.min(2 ** attempt * 1000 + Math.random() * 500, 60_000);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  // Unreachable — the loop either returns or throws on the last attempt.
  throw new Error("withRateLimitRetry: exhausted attempts without throwing");
}
