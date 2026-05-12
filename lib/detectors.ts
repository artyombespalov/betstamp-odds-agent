/**
 * Anomaly detectors for the odds dataset.
 *
 * Three detectors:
 *   - Stale lines: per-game median timestamp deviation
 *   - Outlier prices: MAD z-score on no-vig implied prob across books
 *   - Cross-book arbitrage: best-of-each-side combined implied prob < 1
 *
 * Median + MAD are used (not mean + stddev) so a single anomaly cannot
 * drag the baseline and mask itself.
 */

import { parseISO } from "date-fns";
import { median, medianAbsoluteDeviation } from "simple-statistics";
import { flattenAll } from "./dataset";
import { americanToImpliedProb, bestPriceAcrossBooks, detectArbitragePair } from "./odds-math";
import type { Market, OddsRecord, PricePoint, Side } from "./types";
import { groupBy } from "./util";

export type Severity = "low" | "medium" | "high";

/** Canonical side ordering — keeps detector output deterministic regardless of input record order. */
const CANONICAL_SIDES: Record<Market, [Side, Side]> = {
  spread: ["home", "away"],
  moneyline: ["home", "away"],
  total: ["over", "under"],
};

/** Minimum samples needed to compute a meaningful MAD-based z-score. */
const MIN_SAMPLES_FOR_MAD = 4;

function severityFromMagnitude(magnitude: number, mid: number, high: number): Severity {
  if (magnitude >= high) return "high";
  if (magnitude >= mid) return "medium";
  return "low";
}

// ----------------------------------------------------------------------
// Stale lines
// ----------------------------------------------------------------------

export interface StaleLineFlag {
  type: "stale_line";
  gameId: string;
  sportsbook: string;
  lastUpdated: string;
  medianLastUpdated: string;
  minutesBehindMedian: number;
  severity: Severity;
}

/**
 * Flag any record whose `last_updated` is more than `thresholdMinutes`
 * behind the per-game median timestamp.
 */
export function detectStaleLines(
  records: OddsRecord[],
  thresholdMinutes = 60
): StaleLineFlag[] {
  const flags: StaleLineFlag[] = [];
  const byGame = groupBy(records, (r) => r.game_id);

  for (const [gameId, gameRecords] of byGame) {
    const timestamps = gameRecords.map((r) => parseISO(r.last_updated).getTime());
    const medianTs = median(timestamps);
    const medianIso = new Date(medianTs).toISOString();

    for (const r of gameRecords) {
      const recordTs = parseISO(r.last_updated).getTime();
      const minutesBehind = (medianTs - recordTs) / 60_000;
      if (minutesBehind > thresholdMinutes) {
        flags.push({
          type: "stale_line",
          gameId,
          sportsbook: r.sportsbook,
          lastUpdated: r.last_updated,
          medianLastUpdated: medianIso,
          minutesBehindMedian: Math.round(minutesBehind),
          severity: severityFromMagnitude(minutesBehind, 120, 360),
        });
      }
    }
  }

  return flags;
}

// ----------------------------------------------------------------------
// Outlier prices
// ----------------------------------------------------------------------

export interface OutlierPriceFlag {
  type: "outlier_price";
  gameId: string;
  sportsbook: string;
  market: Market;
  side: Side;
  odds: number;
  impliedProb: number;
  medianImpliedProb: number;
  deviationPp: number;
  madZScore: number;
  severity: Severity;
}

/**
 * Modified z-score using median + MAD. Robust to single outliers.
 * The 0.6745 constant scales MAD so a normal-distribution z-score is
 * roughly comparable.
 */
function modifiedZ(value: number, med: number, mad: number): number {
  if (mad === 0) return value === med ? 0 : Number.POSITIVE_INFINITY;
  return Math.abs((0.6745 * (value - med)) / mad);
}

export function detectOutlierPrices(
  records: OddsRecord[],
  zThreshold = 2.5
): OutlierPriceFlag[] {
  const flags: OutlierPriceFlag[] = [];
  const points = flattenAll(records);
  const grouped = groupBy(points, (p) => `${p.game_id}|${p.market}|${p.side}` as const);

  for (const [, sidePoints] of grouped) {
    if (sidePoints.length < MIN_SAMPLES_FOR_MAD) continue;

    const probs = sidePoints.map((p) => americanToImpliedProb(p.odds));
    const med = median(probs);
    const mad = medianAbsoluteDeviation(probs);

    for (let i = 0; i < sidePoints.length; i++) {
      const p = sidePoints[i]!;
      const prob = probs[i]!;
      const z = modifiedZ(prob, med, mad);
      if (z >= zThreshold) {
        flags.push({
          type: "outlier_price",
          gameId: p.game_id,
          sportsbook: p.sportsbook,
          market: p.market,
          side: p.side,
          odds: p.odds,
          impliedProb: prob,
          medianImpliedProb: med,
          deviationPp: (prob - med) * 100,
          madZScore: z,
          severity: severityFromMagnitude(z, 3.5, 5),
        });
      }
    }
  }

  return flags;
}

// ----------------------------------------------------------------------
// Outlier lines (spread / total only — moneyline has no line value)
// ----------------------------------------------------------------------

export interface OutlierLineFlag {
  type: "outlier_line";
  gameId: string;
  sportsbook: string;
  market: "spread" | "total";
  line: number;
  medianLine: number;
  /** Absolute distance from per-game median line, in line units. */
  lineDeviation: number;
  severity: Severity;
}

/**
 * Flag spread/total LINES (not prices) that deviate from the per-game
 * cross-book median by more than `thresholdPoints` line units.
 *
 * This is a different signal from `detectOutlierPrices`: a book may charge
 * a normal vig on a market while posting a wildly off-market LINE. Common
 * causes are stale lines, feed errors, or aggressive line shading.
 */
export function detectOutlierLines(
  records: OddsRecord[],
  thresholdPoints = 2.0
): OutlierLineFlag[] {
  const flags: OutlierLineFlag[] = [];
  const points = flattenAll(records).filter(
    (p) => p.line !== null && p.market !== "moneyline"
  );

  // Group by (game, market). Lines for the two sides are mirrored
  // (spread: ±X, total: same line on both sides), so we dedupe by sportsbook
  // within each group to avoid double-counting.
  const grouped = groupBy(points, (p) => `${p.game_id}|${p.market}` as const);

  for (const [, marketPoints] of grouped) {
    // One line per sportsbook (use the first side encountered)
    const linesByBook = new Map<string, number>();
    for (const p of marketPoints) {
      if (!linesByBook.has(p.sportsbook)) linesByBook.set(p.sportsbook, p.line!);
    }
    const lineValues = Array.from(linesByBook.values());
    if (lineValues.length < 3) continue;

    const med = median(lineValues);

    for (const [sportsbook, line] of linesByBook) {
      const deviation = Math.abs(line - med);
      if (deviation > thresholdPoints) {
        const sample = marketPoints.find((p) => p.sportsbook === sportsbook)!;
        flags.push({
          type: "outlier_line",
          gameId: sample.game_id,
          sportsbook,
          market: sample.market as "spread" | "total",
          line,
          medianLine: med,
          lineDeviation: deviation,
          severity: severityFromMagnitude(deviation, 4, 6),
        });
      }
    }
  }

  return flags;
}

// ----------------------------------------------------------------------
// Arbitrage
// ----------------------------------------------------------------------

export interface ArbitrageFlag {
  type: "arbitrage";
  gameId: string;
  market: Market;
  bookA: { sportsbook: string; side: Side; odds: number };
  bookB: { sportsbook: string; side: Side; odds: number };
  combinedImpliedProb: number;
  profitMarginPct: number;
  stakeFractionA: number;
  stakeFractionB: number;
  severity: Severity;
}

interface ArbitrageOptions {
  /** If set, exclude records with last_updated more than N minutes behind their game median. */
  excludeStaleMinutes?: number;
}

/**
 * For each game/market, compare the best price on each side across all books.
 * If their combined implied probability < 1, it's an arbitrage opportunity.
 */
export function detectArbitrage(
  records: OddsRecord[],
  options: ArbitrageOptions = {}
): ArbitrageFlag[] {
  let activeRecords = records;
  if (options.excludeStaleMinutes !== undefined) {
    const stale = new Set(
      detectStaleLines(records, options.excludeStaleMinutes).map(
        (f) => `${f.gameId}|${f.sportsbook}`
      )
    );
    activeRecords = records.filter(
      (r) => !stale.has(`${r.game_id}|${r.sportsbook}`)
    );
  }

  const flags: ArbitrageFlag[] = [];
  const points = flattenAll(activeRecords);
  const byGameMarket = groupBy(points, (p) => `${p.game_id}|${p.market}` as const);

  for (const [key, marketPoints] of byGameMarket) {
    const market = key.split("|")[1] as Market;
    const [sideAName, sideBName] = CANONICAL_SIDES[market];
    const sideAPoints = marketPoints.filter((p) => p.side === sideAName);
    const sideBPoints = marketPoints.filter((p) => p.side === sideBName);
    if (sideAPoints.length === 0 || sideBPoints.length === 0) continue;

    const bestA = bestPriceAcrossBooks(sideAPoints);
    const bestB = bestPriceAcrossBooks(sideBPoints);

    // Cross-book only — a single book pricing both sides would mean the book
    // is offering an arb to itself, which is structurally interesting but
    // usually a data error.
    if (bestA.sportsbook === bestB.sportsbook) continue;

    const arb = detectArbitragePair(bestA, bestB);
    if (!arb) continue;

    flags.push({
      type: "arbitrage",
      gameId: bestA.game_id,
      market: bestA.market,
      bookA: { sportsbook: bestA.sportsbook, side: bestA.side, odds: bestA.odds },
      bookB: { sportsbook: bestB.sportsbook, side: bestB.side, odds: bestB.odds },
      combinedImpliedProb: arb.combinedImpliedProb,
      profitMarginPct: arb.profitMarginPct,
      stakeFractionA: arb.stakeFractionA,
      stakeFractionB: arb.stakeFractionB,
      severity: severityFromMagnitude(arb.profitMarginPct, 1, 3),
    });
  }

  return flags;
}


