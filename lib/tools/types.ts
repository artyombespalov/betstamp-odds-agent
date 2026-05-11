/**
 * Shared types for the agent's tool layer.
 *
 * Every tool follows the same contract:
 *   - input is validated with a Zod schema (which doubles as the JSON Schema
 *     served to Anthropic via the `tools` API parameter)
 *   - output is wrapped in a discriminated `ToolResult` envelope so the LLM
 *     can pattern-match on `ok` and self-correct on errors
 */

import type { z } from "zod";

export interface ToolErrorPayload {
  code: string;
  message: string;
  /** Optional hint to nudge the LLM toward a fix on retry. */
  hint?: string;
}

export interface ToolOk<T> {
  ok: true;
  data: T;
  /** Optional informational hint (e.g., "no results — try lowering the threshold"). */
  hint?: string;
}

export interface ToolErr {
  ok: false;
  error: ToolErrorPayload;
}

export type ToolResult<T> = ToolOk<T> | ToolErr;

export interface ToolDefinition<TInput = unknown, TOutput = unknown> {
  name: string;
  description: string;
  inputSchema: z.ZodType<TInput>;
  handler: (input: TInput) => ToolResult<TOutput> | Promise<ToolResult<TOutput>>;
}

export function ok<T>(data: T, hint?: string): ToolOk<T> {
  return hint ? { ok: true, data, hint } : { ok: true, data };
}

export function err(code: string, message: string, hint?: string): ToolErr {
  return { ok: false, error: { code, message, ...(hint ? { hint } : {}) } };
}
