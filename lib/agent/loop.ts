/**
 * Agent loop — the actual `while (stop_reason === "tool_use")` runner.
 *
 * Two entry points share one core:
 *   - `runAgent`     — non-streaming, returns the final assistant message
 *                      plus the trace of tool calls + results
 *   - `runAgentStream` — async generator that yields events as the agent
 *                      reasons (assistant text deltas, tool_use, tool_result)
 *
 * Both enforce a `maxIterations` cap so a misbehaving model can't loop
 * forever, and both go through the same `executeTool` boundary so the
 * tool-use surface stays uniform.
 */

import Anthropic from "@anthropic-ai/sdk";
import type {
  Message,
  MessageParam,
  TextBlock,
  ToolResultBlockParam,
  ToolUseBlock,
} from "@anthropic-ai/sdk/resources/messages";
import { env } from "../env";
import { sanitizeErrorMessage } from "../api/stream";
import {
  anthropicToolDefinitions,
  executeTool,
  type AnthropicToolDefinition,
} from "../tools";
import type { ToolResult } from "../tools/types";
import { withRateLimitRetry } from "./retry";

type ToolExecutor = (name: string, input: unknown) => Promise<ToolResult<unknown>>;

const RETRY_AGENT = { maxAttempts: 3, label: "agent_loop" } as const;

// ----------------------------------------------------------------------
// Types
// ----------------------------------------------------------------------

export interface ToolCallTrace {
  id: string;
  name: string;
  input: unknown;
  result: ToolResult<unknown>;
}

export interface RunAgentOptions {
  model?: string;
  systemPrompt: string;
  messages: MessageParam[];
  /**
   * Cap on assistant turns (one per Anthropic API call). Default 8.
   * Briefing mode typically wants more (10–12) since it may call several
   * read tools before the final structured-output tool.
   */
  maxIterations?: number;
  /** Output token cap per turn. Default 4096. Briefing mode may need more. */
  maxTokens?: number;
  /**
   * Tool list to expose to the model. Defaults to chat-mode read tools.
   * Briefing mode passes `anthropicBriefingToolDefinitions` to add
   * `submit_briefing`.
   */
  tools?: AnthropicToolDefinition[];
  /**
   * Dispatch function for executing a tool call. Defaults to chat-mode
   * `executeTool`. Briefing mode passes `executeBriefingTool` so that
   * `submit_briefing` is reachable. Keeping this orthogonal to `tools`
   * means dispatch surface = advertised surface, by construction.
   */
  executor?: ToolExecutor;
  /** Override for tests; defaults to a real Anthropic client. */
  client?: Anthropic;
}

export interface RunAgentResult {
  finalMessage: Message;
  text: string;
  toolCalls: ToolCallTrace[];
  iterations: number;
  stopReason: Message["stop_reason"];
}

export type AgentEvent =
  | { type: "text_delta"; delta: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; result: ToolResult<unknown> }
  | { type: "iteration"; n: number }
  | { type: "done"; result: RunAgentResult }
  | { type: "error"; error: { code: string; message: string } };

const DEFAULT_MODEL = "claude-sonnet-4-6";
const DEFAULT_MAX_ITERATIONS = 8;
const DEFAULT_MAX_TOKENS = 4096;

// ----------------------------------------------------------------------
// Non-streaming
// ----------------------------------------------------------------------

export async function runAgent(options: RunAgentOptions): Promise<RunAgentResult> {
  const client = options.client ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const model = options.model ?? DEFAULT_MODEL;
  const maxIterations = options.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;

  const messages: MessageParam[] = [...options.messages];
  const toolCalls: ToolCallTrace[] = [];
  const executor: ToolExecutor = options.executor ?? executeTool;
  let finalMessage: Message | null = null;

  for (let i = 0; i < maxIterations; i++) {
    const response = await withRateLimitRetry(
      () =>
        client.messages.create({
          model,
          max_tokens: maxTokens,
          system: options.systemPrompt,
          tools: options.tools ?? anthropicToolDefinitions,
          messages,
        }),
      RETRY_AGENT
    );

    finalMessage = response;

    if (response.stop_reason !== "tool_use") {
      return {
        finalMessage: response,
        text: extractText(response),
        toolCalls,
        iterations: i + 1,
        stopReason: response.stop_reason,
      };
    }

    // Append the assistant turn (text + tool_use blocks) to history.
    messages.push({ role: "assistant", content: response.content });

    // Execute each tool_use block and append the matching tool_result blocks.
    const toolUses = response.content.filter(
      (block): block is ToolUseBlock => block.type === "tool_use"
    );
    const toolResults: ToolResultBlockParam[] = [];
    for (const block of toolUses) {
      const result = await executor(block.name, block.input);
      toolCalls.push({ id: block.id, name: block.name, input: block.input, result });
      toolResults.push({
        type: "tool_result",
        tool_use_id: block.id,
        content: JSON.stringify(result),
        is_error: !result.ok,
      });
    }
    messages.push({ role: "user", content: toolResults });
  }

  // Hit the iteration cap without a terminal stop_reason.
  throw new AgentLoopError(
    "MAX_ITERATIONS_EXCEEDED",
    `Agent did not finish within ${maxIterations} iterations.`,
    {
      lastMessage: finalMessage,
      toolCalls,
    }
  );
}

// ----------------------------------------------------------------------
// Streaming
// ----------------------------------------------------------------------

/**
 * Streaming counterpart to {@link runAgent}.
 *
 * **Error contract:** unlike `runAgent`, this generator does NOT throw.
 * Failures (max iterations exceeded, SDK errors, etc.) are surfaced as
 * `{ type: "error", error: { code, message } }` events. Consumers MUST
 * inspect every event's `type` and forward `error` events to the client
 * — they will not see a thrown exception or rejected promise. This shape
 * matches how Phase 6 routes serialize events as newline-delimited JSON.
 */
export async function* runAgentStream(
  options: RunAgentOptions
): AsyncGenerator<AgentEvent, void, void> {
  const client = options.client ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const model = options.model ?? DEFAULT_MODEL;
  const maxIterations = options.maxIterations ?? DEFAULT_MAX_ITERATIONS;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;

  const messages: MessageParam[] = [...options.messages];
  const toolCalls: ToolCallTrace[] = [];
  const executor: ToolExecutor = options.executor ?? executeTool;
  let finalMessage: Message | null = null;
  let stopReason: Message["stop_reason"] = null;
  let iterationCount = 0;

  try {
    for (let i = 0; i < maxIterations; i++) {
      iterationCount = i + 1;
      yield { type: "iteration", n: iterationCount };

      // Wrap the full stream attempt — creation + iteration + final
      // message — inside the retry. A 429 can surface during async
      // consumption, not just on the initial request, so we have to
      // catch the whole thing. Text deltas are BUFFERED, then flushed
      // only after the attempt succeeds, so a retry doesn't leak partial
      // content from the failed attempt to the client.
      const { response, deltas } = await withRateLimitRetry(async () => {
        const stream = client.messages.stream({
          model,
          max_tokens: maxTokens,
          system: options.systemPrompt,
          tools: options.tools ?? anthropicToolDefinitions,
          messages,
        });
        const buffered: string[] = [];
        for await (const event of stream) {
          if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta"
          ) {
            buffered.push(event.delta.text);
          }
        }
        const final = await stream.finalMessage();
        return { response: final, deltas: buffered };
      }, RETRY_AGENT);

      // Flush the buffered text deltas now that the attempt succeeded.
      for (const delta of deltas) {
        yield { type: "text_delta", delta };
      }
      finalMessage = response;
      stopReason = response.stop_reason;

      if (response.stop_reason !== "tool_use") break;

      messages.push({ role: "assistant", content: response.content });
      const toolUses = response.content.filter(
        (block): block is ToolUseBlock => block.type === "tool_use"
      );
      const toolResults: ToolResultBlockParam[] = [];
      for (const block of toolUses) {
        yield { type: "tool_use", id: block.id, name: block.name, input: block.input };
        const result = await executor(block.name, block.input);
        toolCalls.push({ id: block.id, name: block.name, input: block.input, result });
        yield { type: "tool_result", id: block.id, result };
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content: JSON.stringify(result),
          is_error: !result.ok,
        });
      }
      messages.push({ role: "user", content: toolResults });
    }

    if (!finalMessage) {
      yield { type: "error", error: { code: "NO_RESPONSE", message: "No assistant response received." } };
      return;
    }

    if (finalMessage.stop_reason === "tool_use") {
      yield {
        type: "error",
        error: {
          code: "MAX_ITERATIONS_EXCEEDED",
          message: `Agent did not finish within ${maxIterations} iterations.`,
        },
      };
      return;
    }

    if (finalMessage.stop_reason === "max_tokens") {
      yield {
        type: "error",
        error: {
          code: "MAX_TOKENS_TRUNCATED",
          message:
            `Model output was truncated at ${maxTokens} tokens — the final ` +
            `response was incomplete. Increase maxTokens for this run.`,
        },
      };
      return;
    }

    yield {
      type: "done",
      result: {
        finalMessage,
        text: extractText(finalMessage),
        toolCalls,
        iterations: iterationCount,
        stopReason,
      },
    };
  } catch (e) {
    // Pass through the shared sanitizer — Anthropic SDK auth errors can echo
    // the API key or Authorization header in the message, and this generator
    // yields directly to the client without the route's onError sanitizer
    // running first.
    yield {
      type: "error",
      error: {
        code: "STREAM_FAILED",
        message: sanitizeErrorMessage(e, "The agent stream failed."),
      },
    };
  }
}

// ----------------------------------------------------------------------
// Helpers + errors
// ----------------------------------------------------------------------

/**
 * Concatenate the text portions of an assistant message, dropping any
 * non-text content blocks (tool_use, etc.). Multi-block text is joined
 * with a newline separator to preserve the model's intended breaks.
 */
function extractText(message: Message): string {
  return message.content
    .filter((block): block is TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

export class AgentLoopError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly context: { lastMessage: Message | null; toolCalls: ToolCallTrace[] }
  ) {
    super(message);
    this.name = "AgentLoopError";
  }
}
