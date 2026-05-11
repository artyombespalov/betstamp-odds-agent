import { z } from "zod";
import { detectOutlierPrices, type OutlierPriceFlag } from "../detectors";
import { getRecords } from "../dataset";
import { ok, type ToolDefinition } from "./types";

const DEFAULT_Z = 2.5;

const inputSchema = z
  .object({
    z_threshold: z
      .number()
      .positive()
      .max(10)
      .optional()
      .describe(
        `Modified-z (MAD-based) threshold above which a price is flagged as ` +
          `an outlier vs. the cross-book consensus. Default ${DEFAULT_Z} ≈ 'noticeably off-market'.`
      ),
  })
  .strict();

type Input = z.infer<typeof inputSchema>;

export const findOutlierPricesTool: ToolDefinition<Input, OutlierPriceFlag[]> = {
  name: "find_outlier_prices",
  description:
    "Find prices that deviate sharply from the cross-book consensus on the " +
    "same market and side. Robust to single outliers (uses median + MAD, not " +
    "mean + stddev). Use this to surface potential book pricing errors or " +
    "value opportunities. Lower z_threshold = more sensitive.",
  inputSchema,
  handler: ({ z_threshold = DEFAULT_Z }) => {
    const flags = detectOutlierPrices(getRecords(), z_threshold);
    return flags.length === 0
      ? ok(flags, `No prices crossed z=${z_threshold} — try lowering z_threshold (1.5 = mild outlier).`)
      : ok(flags);
  },
};
