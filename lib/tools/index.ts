/**
 * Central tool registry.
 *
 * - `tools` — array of all tool definitions, each with a Zod input schema
 *   that's the single source of truth for both runtime validation and
 *   the JSON Schema served to Anthropic via the `tools` API parameter.
 * - `anthropicToolDefinitions` — derived JSON Schema array for the SDK.
 * - `executeTool(name, input)` — Zod-validated dispatch with structured
 *   error envelopes on bad input or unknown tool.
 */

import { z } from "zod";
import { findArbitrageTool } from "./find-arbitrage";
import { findOutlierPricesTool } from "./find-outlier-prices";
import { findStaleLinesTool } from "./find-stale-lines";
import { getMarketSummaryTool } from "./get-market-summary";
import { getOddsForGameTool } from "./get-odds-for-game";
import { listGamesTool } from "./list-games";
import { rankSportsbooksByVigTool } from "./rank-sportsbooks";
import { err, type ToolDefinition, type ToolResult } from "./types";

/**
 * Each tool keeps its precise generic type (TInput / TOutput) at definition.
 * The registry stores them as `ToolDefinition<any, any>` because runtime dispatch
 * unifies them via `safeParse` + a discriminated `ToolResult` envelope. Using
 * `satisfies` keeps per-tool types inferred at the source files; the array
 * widening here is honest about the boundary, not a silent any-cast.
 */
export const tools = [
  listGamesTool,
  getMarketSummaryTool,
  findStaleLinesTool,
  findOutlierPricesTool,
  findArbitrageTool,
  rankSportsbooksByVigTool,
  getOddsForGameTool,
] satisfies ReadonlyArray<ToolDefinition<any, any>>;

export const toolByName: ReadonlyMap<string, ToolDefinition<any, any>> = new Map(
  tools.map((t) => [t.name, t as ToolDefinition<any, any>])
);

/**
 * JSON Schema array in the shape Anthropic's `tools` parameter expects:
 * `[{ name, description, input_schema }, ...]`.
 */
export interface AnthropicToolDefinition {
  name: string;
  description: string;
  input_schema: { type: "object"; properties?: Record<string, unknown>; required?: string[]; [k: string]: unknown };
}

export const anthropicToolDefinitions: AnthropicToolDefinition[] = tools.map((t) => {
  const schema = z.toJSONSchema(t.inputSchema, { target: "draft-7" }) as {
    properties?: Record<string, unknown>;
    required?: string[];
    [k: string]: unknown;
  };
  return {
    name: t.name,
    description: t.description,
    input_schema: { ...schema, type: "object" },
  };
});

export async function executeTool(
  name: string,
  rawInput: unknown
): Promise<ToolResult<unknown>> {
  const tool = toolByName.get(name);
  if (!tool) {
    return err(
      "UNKNOWN_TOOL",
      `No tool named "${name}".`,
      `Valid tools: ${Array.from(toolByName.keys()).join(", ")}.`
    );
  }

  const parsed = tool.inputSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    return err(
      "INVALID_INPUT",
      formatZodError(parsed.error),
      "Re-check the tool's input_schema and retry."
    );
  }

  try {
    return await tool.handler(parsed.data);
  } catch (e) {
    return err(
      "HANDLER_THREW",
      e instanceof Error ? e.message : String(e),
      "Internal error in tool handler."
    );
  }
}

function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((i) => `${i.path.length > 0 ? i.path.join(".") + ": " : ""}${i.message}`)
    .join("; ");
}
