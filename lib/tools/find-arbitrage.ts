import { z } from "zod";
import { detectArbitrage, type ArbitrageFlag } from "../detectors";
import { getRecords } from "../dataset";
import { ok, type ToolDefinition } from "./types";

const DEFAULT_STALE_MIN = 60;
const DEFAULT_MIN_EDGE = 0;

const inputSchema = z
  .object({
    exclude_stale_minutes: z
      .number()
      .int()
      .positive()
      .max(24 * 60)
      .optional()
      .describe(
        `Exclude any line more than this many minutes behind its game median ` +
          `before checking for arbitrage. Default ${DEFAULT_STALE_MIN}.`
      ),
    min_edge_pct: z
      .number()
      .min(0)
      .max(100)
      .optional()
      .describe(
        `Minimum profit margin (percentage points) required to surface an arb. ` +
          `Default ${DEFAULT_MIN_EDGE} returns all true arbs; raise to filter low-edge.`
      ),
  })
  .strict();

type Input = z.infer<typeof inputSchema>;

export const findArbitrageTool: ToolDefinition<Input, ArbitrageFlag[]> = {
  name: "find_arbitrage",
  description:
    "Find cross-book arbitrage: pairs of sportsbooks where backing one side " +
    "at one book and the other side at another book guarantees profit " +
    "(combined implied probability < 1). Stale lines are excluded by default " +
    "to avoid phantom arbs. Tune `min_edge_pct` to filter low-edge results " +
    "and `exclude_stale_minutes` to relax/tighten the freshness gate.",
  inputSchema,
  handler: ({
    exclude_stale_minutes = DEFAULT_STALE_MIN,
    min_edge_pct = DEFAULT_MIN_EDGE,
  }) => {
    const flags = detectArbitrage(getRecords(), {
      excludeStaleMinutes: exclude_stale_minutes,
    }).filter((f) => f.profitMarginPct >= min_edge_pct);
    return flags.length === 0
      ? ok(flags, "No arbs found with current filters. Try lowering min_edge_pct.")
      : ok(flags);
  },
};
