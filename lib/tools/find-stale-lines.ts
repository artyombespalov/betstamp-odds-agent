import { z } from "zod";
import { detectStaleLines, type StaleLineFlag } from "../detectors";
import { getRecords } from "../dataset";
import { ok, type ToolDefinition } from "./types";

const DEFAULT_THRESHOLD_MIN = 60;

const inputSchema = z
  .object({
    threshold_minutes: z
      .number()
      .int()
      .positive()
      .max(24 * 60)
      .optional()
      .describe(
        `Flag any line more than this many minutes behind its per-game median ` +
          `timestamp. Defaults to ${DEFAULT_THRESHOLD_MIN}.`
      ),
  })
  .strict();

type Input = z.infer<typeof inputSchema>;

export const findStaleLinesTool: ToolDefinition<Input, StaleLineFlag[]> = {
  name: "find_stale_lines",
  description:
    "Find sportsbooks whose last-updated timestamp is significantly behind " +
    "the per-game median. A stale line usually means the book hasn't reacted " +
    "to recent market movement — its prices may be off-market.",
  inputSchema,
  handler: ({ threshold_minutes = DEFAULT_THRESHOLD_MIN }) => {
    const flags = detectStaleLines(getRecords(), threshold_minutes);
    return flags.length === 0
      ? ok(flags, `No lines stale by >${threshold_minutes}min — try lowering the threshold.`)
      : ok(flags);
  },
};
