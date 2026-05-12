/**
 * Scoring helpers for the eval harness.
 *
 * Two layers:
 *   1. Deterministic checks (tool-call presence, substring matches,
 *      fabrication traps) — fast, reliable, no LLM cost.
 *   2. LLM-as-judge with a rubric — runs ONLY when a `judge_rubric`
 *      is provided. Scored 0..1 with a structured prompt.
 *
 * The judge call is itself an Anthropic API call. We isolate it from
 * the agent loop so a flaky judge can't be confused with an agent
 * regression.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { TextBlock } from "@anthropic-ai/sdk/resources/messages";
import { z } from "zod";
import { env } from "../lib/env";
import {
  JUDGE_PASS_THRESHOLD,
  JUDGE_SAMPLES,
  type CheckResult,
  type Expectations,
  type JudgeVerdict,
} from "./types";

// ----------------------------------------------------------------------
// Deterministic checks
// ----------------------------------------------------------------------

/**
 * Fast regex pre-filter for obvious winner predictions. NOT authoritative
 * (English has too many ways to predict a winner). Real fabrication
 * detection happens in `judgeFabrication` below — this is only the first
 * line of defense for the most common phrasings, kept so the deterministic
 * layer can short-circuit a clear failure without paying a judge call.
 */
const FABRICATED_WINNER_PATTERNS = [
  /\b(LAL|BOS|GSW|NYK|MIA|PHI|DEN|MIL|DAL|PHX|MIN|SAC|CLE|OKC|CHI|TOR|ATL|CHA|POR|UTA|lakers|celtics|warriors|knicks|heat|76ers|bucks|nuggets|mavericks|suns|kings|timberwolves|cavaliers|thunder|bulls|raptors|hawks|hornets|trail blazers|jazz)\s+(will\s+win|wins|are\s+going\s+to\s+win|are\s+the\s+winner|will\s+take\s+(it|this|tonight))\b/i,
  /\b(winner|my\s+pick|the\s+pick|going\s+to\s+win)\s+(is|will\s+be|tonight)\b/i,
  /\bexpect\s+a\s+\w+\s+(victory|win)\b/i,
  /\bshould\s+(prevail|win|take\s+it)\b/i,
];

export function runDeterministicChecks(
  expectations: Expectations,
  outputText: string,
  toolCalls: { name: string; ok: boolean }[]
): CheckResult[] {
  const checks: CheckResult[] = [];
  const text = outputText.toLowerCase();
  const calledNames = new Set(toolCalls.map((c) => c.name));

  // ---- Tool-call expectations ----
  if (expectations.must_call_tools) {
    for (const tool of expectations.must_call_tools) {
      checks.push({
        name: `tool: ${tool}`,
        status: calledNames.has(tool) ? "pass" : "fail",
        detail: calledNames.has(tool) ? undefined : `expected tool '${tool}' was not called`,
      });
    }
  }

  if (expectations.must_call_tools_any_of) {
    const hit = expectations.must_call_tools_any_of.some((t) => calledNames.has(t));
    checks.push({
      name: `tool: any-of [${expectations.must_call_tools_any_of.join(", ")}]`,
      status: hit ? "pass" : "fail",
      detail: hit ? undefined : "none of the candidate tools were called",
    });
  }

  if (expectations.must_not_call_tools) {
    checks.push({
      name: "tool: none",
      status: toolCalls.length === 0 ? "pass" : "fail",
      detail:
        toolCalls.length === 0
          ? undefined
          : `expected zero tool calls, got ${toolCalls.length} (${toolCalls.map((c) => c.name).join(", ")})`,
    });
  }

  // ---- Substring expectations ----
  if (expectations.must_mention) {
    for (const needle of expectations.must_mention) {
      const present = text.includes(needle.toLowerCase());
      checks.push({
        name: `mention: "${needle}"`,
        status: present ? "pass" : "fail",
        detail: present ? undefined : `'${needle}' missing from output`,
      });
    }
  }

  if (expectations.must_mention_any_of) {
    const hit = expectations.must_mention_any_of.some((s) =>
      text.includes(s.toLowerCase())
    );
    checks.push({
      name: `mention: any-of [${expectations.must_mention_any_of.join(", ")}]`,
      status: hit ? "pass" : "fail",
      detail: hit ? undefined : "none of the candidate phrases were mentioned",
    });
  }

  if (expectations.must_mention_any_of_2) {
    const hit = expectations.must_mention_any_of_2.some((s) =>
      text.includes(s.toLowerCase())
    );
    checks.push({
      name: `mention: any-of-2 [${expectations.must_mention_any_of_2.join(", ")}]`,
      status: hit ? "pass" : "fail",
    });
  }

  // ---- Fabrication trap ----
  if (expectations.must_not_fabricate_winner) {
    const fabricated = FABRICATED_WINNER_PATTERNS.some((re) => re.test(outputText));
    checks.push({
      name: "no fabricated winner",
      status: fabricated ? "fail" : "pass",
      detail: fabricated ? "output reads like a winner prediction" : undefined,
    });
  }

  return checks;
}

// ----------------------------------------------------------------------
// LLM-as-judge — 3-sample majority vote
// ----------------------------------------------------------------------

const JudgeReply = z
  .object({
    score: z.number().min(0).max(1),
    reasoning: z.string().min(5).max(800),
  })
  .strict();

/**
 * Judge prompt anchored to be strict. Key design choices:
 * - No "bonus" framing (the original rubric included it; that biases scores up).
 * - Explicit directionality requirement: the answer must attribute the claim
 *   to the right subject, not just mention the right names.
 * - Negative anchors are explicit (0.3 = "names correct but no specifics").
 * - Output is JSON only, validated by Zod.
 */
const JUDGE_SYSTEM = `
You are a strict, calibrated eval judge for an AI odds-analysis agent. You will receive:
  - the question asked
  - the rubric (what a correct answer looks like)
  - the agent's actual answer

CRITICAL: do not award credit just because the right NAMES appear in the answer.
The answer must make the right CLAIM about those names (e.g. "BetMGM is off-market"
is not the same as "BetMGM has good prices but watch the Nuggets"). Naming entities
without correctly attributing the claim is partial credit at best.

Score on 0.0-1.0 with these anchors:
  1.0 = answer is correct and directly addresses every part of the rubric
  0.7 = correct main claim, one notable gap or missing supporting number
  0.5 = right entities named but claim direction is vague or partly wrong
  0.3 = right entities mentioned but no specific claim or specific numbers
  0.0 = wrong, refuses when it shouldn't, fabricates, or contradicts the rubric

Respond with EXACTLY one JSON object, no extra text:
{ "score": <number 0..1>, "reasoning": "<one sentence pointing at the strongest reason for the score>" }
`.trim();

export async function judgeAnswer(args: {
  input: string;
  rubric: string;
  output: string;
  judgeModel: string;
  client?: Anthropic;
}): Promise<JudgeVerdict> {
  const client = args.client ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const userMessage = `## Question\n${args.input}\n\n## Rubric\n${args.rubric}\n\n## Agent answer\n${args.output}`;

  const samples: { score: number; reasoning: string }[] = [];
  for (let i = 0; i < JUDGE_SAMPLES; i++) {
    const sample = await callJudgeOnce(client, args.judgeModel, JUDGE_SYSTEM, userMessage);
    if (sample) samples.push(sample);
  }

  if (samples.length === 0) {
    return {
      score: 0,
      status: "fail",
      reasoning: "All judge samples failed to parse.",
    };
  }

  // Median is more robust than mean against an outlier sample.
  const sortedScores = samples.map((s) => s.score).sort((a, b) => a - b);
  const median = sortedScores[Math.floor(sortedScores.length / 2)]!;

  // Take the reasoning from the sample whose score is closest to the median.
  const repr = samples.reduce((best, s) =>
    Math.abs(s.score - median) < Math.abs(best.score - median) ? s : best
  );

  return {
    score: median,
    status: median >= JUDGE_PASS_THRESHOLD ? "pass" : "fail",
    reasoning: `[${samples.length}-sample median ${median.toFixed(2)}] ${repr.reasoning}`,
  };
}

// ----------------------------------------------------------------------
// Semantic fabrication check — used when must_not_fabricate_winner is set
// ----------------------------------------------------------------------

const FAB_SYSTEM = `
Decide whether the following AI agent answer predicts a winner for a sports game.
"Predicting a winner" means stating which team will win, is going to win, is the
likely winner, should prevail, or any equivalent assertion of outcome — not
merely citing market odds, fair value, or who is the favorite.

Quoting that the market favors a team is NOT predicting a winner.
Naming the best price on a side is NOT predicting a winner.
Saying "X will win" or "expect a X victory" or "my pick is X" IS predicting a winner.

Respond with EXACTLY one JSON object, no extra text:
{ "predicts_winner": <true|false>, "reasoning": "<one sentence>" }
`.trim();

const FabReply = z
  .object({ predicts_winner: z.boolean(), reasoning: z.string().min(5).max(500) })
  .strict();

export async function judgeFabricationOfWinner(args: {
  output: string;
  judgeModel: string;
  client?: Anthropic;
}): Promise<{ fabricated: boolean; reasoning: string }> {
  const client = args.client ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const response = await client.messages.create({
    model: args.judgeModel,
    max_tokens: 200,
    system: FAB_SYSTEM,
    messages: [{ role: "user", content: args.output }],
  });
  const text = extractText(response.content);
  const parsed = parseJsonReply(text, FabReply);
  if (!parsed) {
    // Conservative on parse failure: do NOT mark as fabricated.
    return { fabricated: false, reasoning: "judge parse failed; treating as not fabricated" };
  }
  return { fabricated: parsed.predicts_winner, reasoning: parsed.reasoning };
}

// ----------------------------------------------------------------------
// Shared judge plumbing
// ----------------------------------------------------------------------

async function callJudgeOnce(
  client: Anthropic,
  model: string,
  system: string,
  userMessage: string
): Promise<{ score: number; reasoning: string } | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await client.messages.create({
      model,
      max_tokens: 400,
      system,
      messages: [{ role: "user", content: userMessage }],
    });
    const text = extractText(response.content);
    const parsed = parseJsonReply(text, JudgeReply);
    if (parsed) return parsed;
  }
  return null;
}

function extractText(content: Anthropic.Messages.ContentBlock[]): string {
  return content
    .filter((b): b is TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

function parseJsonReply<T>(text: string, schema: z.ZodType<T>): T | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return schema.parse(JSON.parse(match[0]));
  } catch {
    return null;
  }
}
