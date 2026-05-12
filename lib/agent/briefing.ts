/**
 * Briefing entrypoint.
 *
 * Wraps `runAgent` in BRIEFING mode, expects exactly one `submit_briefing`
 * tool call, and returns the validated structured payload alongside the
 * full tool-call trace (so the UI can show "the agent called these tools
 * to build this briefing").
 */

import type Anthropic from "@anthropic-ai/sdk";
import { BriefingPayload, type BriefingPayloadType } from "./briefing-schema";
import { runAgent, runAgentStream, type AgentEvent, type ToolCallTrace } from "./loop";
import { BRIEFING_KICKOFF_MESSAGE, BRIEFING_SYSTEM_PROMPT } from "./system-prompt";
import { anthropicBriefingToolDefinitions, executeBriefingTool } from "../tools";

/**
 * Default cap for briefing runs. Realistic flow: list_games + several
 * get_market_summary calls + the three detector tools + rank_sportsbooks +
 * submit_briefing ≈ 12-14 turns. 16 leaves slack for retries.
 */
const DEFAULT_MAX_ITERATIONS = 16;

export interface RunBriefingOptions {
  model?: string;
  client?: Anthropic;
  maxIterations?: number;
  maxTokens?: number;
  /** Override system prompt (e.g. for tests). */
  systemPrompt?: string;
}

export interface BriefingResult {
  payload: BriefingPayloadType;
  toolCalls: ToolCallTrace[];
  iterations: number;
}

export async function runBriefing(options: RunBriefingOptions = {}): Promise<BriefingResult> {
  const result = await runAgent({
    systemPrompt: options.systemPrompt ?? BRIEFING_SYSTEM_PROMPT,
    messages: [{ role: "user", content: BRIEFING_KICKOFF_MESSAGE }],
    tools: anthropicBriefingToolDefinitions,
    executor: executeBriefingTool,
    model: options.model,
    client: options.client,
    maxIterations: options.maxIterations ?? DEFAULT_MAX_ITERATIONS,
    maxTokens: options.maxTokens,
  });

  return extractBriefing(result.toolCalls, result.iterations);
}

/**
 * Streaming counterpart. Forwards every agent event AND yields a final
 * `briefing` event with the validated payload (or an `error` event if the
 * agent never submitted one).
 */
export type BriefingEvent =
  | AgentEvent
  | {
      type: "briefing";
      payload: BriefingPayloadType;
      toolCalls: ToolCallTrace[];
      iterations: number;
    };

export async function* runBriefingStream(
  options: RunBriefingOptions = {}
): AsyncGenerator<BriefingEvent, void, void> {
  let iterationCount = 0;
  let terminated = false;

  for await (const event of runAgentStream({
    systemPrompt: options.systemPrompt ?? BRIEFING_SYSTEM_PROMPT,
    messages: [{ role: "user", content: BRIEFING_KICKOFF_MESSAGE }],
    tools: anthropicBriefingToolDefinitions,
    executor: executeBriefingTool,
    model: options.model,
    client: options.client,
    maxIterations: options.maxIterations ?? DEFAULT_MAX_ITERATIONS,
    maxTokens: options.maxTokens,
  })) {
    yield event;

    if (event.type === "iteration") iterationCount = event.n;

    if (event.type === "done") {
      terminated = true;
      try {
        const briefing = extractBriefing(event.result.toolCalls, event.result.iterations);
        yield { type: "briefing", ...briefing };
      } catch (e) {
        const reason =
          e instanceof BriefingNotSubmittedError ? e.reason : "unknown";
        yield {
          type: "error",
          error: {
            code: `BRIEFING_${reason.toUpperCase()}`,
            message: e instanceof Error ? e.message : String(e),
          },
        };
      }
      return;
    }
    if (event.type === "error") {
      terminated = true;
      return;
    }
  }

  // Defensive: stream ended with no `done` and no `error`. Should be unreachable
  // given runAgentStream's contract; here in case the upstream contract changes.
  if (!terminated) {
    yield {
      type: "error",
      error: {
        code: "STREAM_ENDED_PREMATURELY",
        message: `Stream ended after ${iterationCount} iterations without a terminal event.`,
      },
    };
  }
}

// ----------------------------------------------------------------------
// Internals
// ----------------------------------------------------------------------

function extractBriefing(toolCalls: ToolCallTrace[], iterations: number): BriefingResult {
  const submissions = toolCalls.filter((c) => c.name === "submit_briefing");

  if (submissions.length === 0) {
    throw new BriefingNotSubmittedError(
      "not_submitted",
      "Agent did not call submit_briefing. The briefing was not generated."
    );
  }
  if (submissions.length > 1) {
    throw new BriefingNotSubmittedError(
      "duplicate",
      `Agent called submit_briefing ${submissions.length} times; expected exactly 1.`
    );
  }

  const raw = submissions[0]!.input;
  const parsed = BriefingPayload.safeParse(raw);
  if (!parsed.success) {
    throw new BriefingNotSubmittedError(
      "schema_invalid",
      `submit_briefing payload failed schema validation: ${parsed.error.message}`
    );
  }

  return { payload: parsed.data, toolCalls, iterations };
}

export type BriefingFailureReason = "not_submitted" | "duplicate" | "schema_invalid";

export class BriefingNotSubmittedError extends Error {
  constructor(
    public readonly reason: BriefingFailureReason,
    message: string
  ) {
    super(message);
    this.name = "BriefingNotSubmittedError";
  }
}
