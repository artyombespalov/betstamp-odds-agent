/**
 * Structured briefing schema.
 *
 * The LLM produces the daily briefing by calling a `submit_briefing` tool
 * whose input matches this schema. Because the schema IS the contract,
 * we get JSON-mode-like rigor without JSON-mode's brittleness — and the
 * Anthropic API rejects malformed payloads at the schema layer.
 */

import { z } from "zod";

const SeverityEnum = z.enum(["low", "medium", "high"]);

export const AnomalyEntry = z
  .object({
    kind: z
      .enum(["stale_line", "outlier_price", "outlier_line", "arbitrage", "other"])
      .describe("What kind of anomaly this is."),
    headline: z
      .string()
      .min(10)
      .max(200)
      .describe(
        "One-sentence summary the analyst will see in the briefing list. " +
          "Name the book and game involved."
      ),
    detail: z
      .string()
      .min(20)
      .max(600)
      .describe(
        "2-3 sentence explanation. Cite the tool result that surfaced it " +
          "(e.g. 'find_outlier_prices flagged BetMGM at z=4.2')."
      ),
    severity: SeverityEnum.describe(
      "How material this is for the analyst's review today."
    ),
    confidence: z
      .number()
      .min(0)
      .max(1)
      .default(0.5)
      .describe(
        "How confident YOU are this is real, on a 0..1 scale. Reason from " +
          "the actual tool output you saw, not from a fixed table — large " +
          "magnitudes are stronger evidence; signals contradicted by other " +
          "indicators (e.g. an arb that depends on a stale book) deserve " +
          "lower confidence even when the headline number is large."
      ),
    affected_game_id: z.string().optional(),
    affected_sportsbook: z.string().optional(),
  })
  .strict();

export const ValueOpportunity = z
  .object({
    headline: z
      .string()
      .min(10)
      .max(200)
      .describe(
        "One-sentence pitch: which side, which book, what the edge is."
      ),
    rationale: z
      .string()
      .min(20)
      .max(600)
      .describe(
        "Why this is value. Reference the tool result (best price vs " +
          "consensus / no-vig fair odds) so the analyst can verify."
      ),
    game_id: z.string(),
    market: z.enum(["spread", "moneyline", "total"]),
    side: z.enum(["home", "away", "over", "under"]),
    sportsbook: z.string(),
    odds: z.number().int(),
    confidence: z
      .number()
      .min(0)
      .max(1)
      .default(0.5)
      .describe(
        "How confident YOU are this is genuine value (not feed error or " +
          "stale line), on a 0..1 scale. Reason from the actual evidence: " +
          "a large gap vs no-vig fair price on a fresh book deserves higher " +
          "confidence; the same gap on a flagged book or shadowing a feed " +
          "error deserves lower confidence even if the headline edge looks big."
      ),
  })
  .strict();

// ----------------------------------------------------------------------
// Confidence band thresholds — exported so the renderer never drifts
// from the prompt. Conceptual, not number-from-the-tool.
// ----------------------------------------------------------------------

export const CONFIDENCE_BANDS = {
  strong: 0.75, // "I'd act on this"
  moderate: 0.55, // "worth noting, verify before acting"
} as const;

export const SportsbookRanking = z
  .object({
    sportsbook: z.string(),
    rank: z.number().int().positive(),
    mean_vig_pct: z
      .number()
      .describe("Mean vig as percentage points (e.g. 4.76 for 4.76%)."),
    note: z
      .string()
      .max(300)
      .optional()
      .describe("Optional one-line take (e.g. 'tightest pricing on the slate')."),
  })
  .strict();

export const BriefingPayload = z
  .object({
    overview: z
      .string()
      .min(40)
      .max(800)
      .describe(
        "2-4 sentence framing of today's slate: how many games, time " +
          "window, anything notable."
      ),
    anomalies: z
      .array(AnomalyEntry)
      .min(0)
      .max(20)
      .describe(
        "Anomalies surfaced by the detector tools, ordered by severity. " +
          "Empty array is acceptable if nothing was flagged — be explicit " +
          "about that in the overview rather than padding this list."
      ),
    top_values: z
      .array(ValueOpportunity)
      .min(0)
      .max(8)
      .describe(
        "Best value opportunities found across the slate (up to 8). " +
          "If no clear value exists, return an empty array — do not pad."
      ),
    sportsbook_rankings: z
      .array(SportsbookRanking)
      .min(0)
      .max(20)
      .describe(
        "Books ranked by overall pricing quality, lowest-vig first. " +
          "Reference rank_sportsbooks_by_vig output."
      ),
    caveats: z
      // Cap at 500 chars to match the longer prose fields (detail/rationale
      // are 600). 300 was too tight — analyst-grade caveats routinely run
      // 300-450 chars and the model would self-correct on retry, which
      // worked but exposed an unnecessary failed-tool-call pill in the UI.
      .array(z.string().min(5).max(500))
      .min(0)
      .max(10)
      .describe(
        "Anything the analyst should be aware of: missing data, methodology " +
          "limits, low-confidence calls. Empty is fine if the dataset is clean."
      ),
  })
  .strict();

export type BriefingPayloadType = z.infer<typeof BriefingPayload>;
export type AnomalyEntryType = z.infer<typeof AnomalyEntry>;
export type ValueOpportunityType = z.infer<typeof ValueOpportunity>;
export type SportsbookRankingType = z.infer<typeof SportsbookRanking>;
