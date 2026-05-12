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
import { findOutlierLinesTool } from "./find-outlier-lines";
import { findOutlierPricesTool } from "./find-outlier-prices";
import { findStaleLinesTool } from "./find-stale-lines";
import { getMarketSummaryTool } from "./get-market-summary";
import { getOddsForGameTool } from "./get-odds-for-game";
import { listGamesTool } from "./list-games";
import { rankSportsbooksByVigTool } from "./rank-sportsbooks";
import { submitBriefingTool } from "./submit-briefing";
import { err, type ToolDefinition, type ToolResult } from "./types";

/**
 * Read-only tools — what the chat agent and the briefing agent both see for
 * exploring the dataset.
 */
export const readTools = [
  listGamesTool,
  getMarketSummaryTool,
  findStaleLinesTool,
  findOutlierPricesTool,
  findOutlierLinesTool,
  findArbitrageTool,
  rankSportsbooksByVigTool,
  getOddsForGameTool,
] satisfies ReadonlyArray<ToolDefinition<any, any>>;

/** Briefing mode adds the structured-output `submit_briefing` tool. */
export const briefingTools = [
  ...readTools,
  submitBriefingTool,
] satisfies ReadonlyArray<ToolDefinition<any, any>>;

/** Default registry for the agent loop — chat mode. */
export const tools = readTools;

/**
 * Dispatch table for chat mode. Submitting a briefing is intentionally NOT
 * reachable here — only the briefing executor (below) can dispatch it.
 */
export const toolByName: ReadonlyMap<string, ToolDefinition<any, any>> = new Map(
  readTools.map((t) => [t.name, t as ToolDefinition<any, any>])
);

/** Dispatch table for briefing mode — read tools plus submit_briefing. */
export const briefingToolByName: ReadonlyMap<string, ToolDefinition<any, any>> = new Map(
  briefingTools.map((t) => [t.name, t as ToolDefinition<any, any>])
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

function toAnthropicDefs(
  list: ReadonlyArray<ToolDefinition<any, any>>
): AnthropicToolDefinition[] {
  return list.map((t) => {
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
}

/** Default Anthropic-shaped tool list for chat mode (read tools only). */
export const anthropicToolDefinitions: AnthropicToolDefinition[] = toAnthropicDefs(readTools);

/** Briefing mode tool list — read tools plus submit_briefing. */
export const anthropicBriefingToolDefinitions: AnthropicToolDefinition[] =
  toAnthropicDefs(briefingTools);

function buildExecutor(dispatch: ReadonlyMap<string, ToolDefinition<any, any>>) {
  return async function execute(name: string, rawInput: unknown): Promise<ToolResult<unknown>> {
    const tool = dispatch.get(name);
    if (!tool) {
      return err(
        "UNKNOWN_TOOL",
        `No tool named "${name}".`,
        `Valid tools: ${Array.from(dispatch.keys()).join(", ")}.`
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
  };
}

export const executeTool = buildExecutor(toolByName);
export const executeBriefingTool = buildExecutor(briefingToolByName);

function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((i) => `${i.path.length > 0 ? i.path.join(".") + ": " : ""}${i.message}`)
    .join("; ");
}
