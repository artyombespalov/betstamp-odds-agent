import { z } from "zod";
import { detectOutlierLines, type OutlierLineFlag } from "../detectors";
import { getRecords } from "../dataset";
import { ok, type ToolDefinition } from "./types";

const DEFAULT_THRESHOLD = 2.0;

const inputSchema = z
  .object({
    threshold_points: z
      .number()
      .positive()
      .max(20)
      .optional()
      .describe(
        `Flag spread/total lines that deviate from the per-game median by more ` +
          `than this many line units. Default ${DEFAULT_THRESHOLD}.`
      ),
  })
  .strict();

type Input = z.infer<typeof inputSchema>;

export const findOutlierLinesTool: ToolDefinition<Input, OutlierLineFlag[]> = {
  name: "find_outlier_lines",
  description:
    "Find spread or total LINES (not prices) that deviate sharply from the " +
    "cross-book consensus on the same game. Different signal from " +
    "find_outlier_prices: a book may charge normal vig but post a wildly off-market " +
    "line value (e.g. total at 223.5 when consensus is 217). Common causes are " +
    "stale lines, feed errors, or aggressive shading. Always run alongside " +
    "find_outlier_prices when reviewing a slate.",
  inputSchema,
  handler: ({ threshold_points = DEFAULT_THRESHOLD }) => {
    const flags = detectOutlierLines(getRecords(), threshold_points);
    return flags.length === 0
      ? ok(flags, `No lines deviate by more than ${threshold_points} points — try lowering the threshold.`)
      : ok(flags);
  },
};
