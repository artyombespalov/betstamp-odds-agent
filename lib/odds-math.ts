/**
 * Sportsbook odds math primitives.
 *
 * All conversions follow the standard American-odds definitions:
 *   - Negative odds: |odds| / (|odds| + 100)
 *   - Positive odds: 100 / (odds + 100)
 *
 * Functions are pure and side-effect-free. Inputs are validated at the
 * boundary; downstream code can trust the outputs.
 */

import type { PricePoint } from "./types";

// ----------------------------------------------------------------------
// Conversions
// ----------------------------------------------------------------------

export function americanToImpliedProb(odds: number): number {
  if (!Number.isFinite(odds) || odds === 0) {
    throw new Error(`Invalid American odds: ${odds}`);
  }
  return odds < 0 ? -odds / (-odds + 100) : 100 / (odds + 100);
}

/**
 * Inverse of {@link americanToImpliedProb}.
 *
 * Note: at exactly p = 0.5 both -100 and +100 are valid representations.
 * We canonicalize to -100 (the "favorite" form) so round-trips are deterministic.
 */
export function impliedProbToAmerican(prob: number): number {
  if (!Number.isFinite(prob) || prob <= 0 || prob >= 1) {
    throw new Error(`Implied probability must be in (0, 1), got: ${prob}`);
  }
  const american = prob >= 0.5 ? -100 * (prob / (1 - prob)) : 100 * ((1 - prob) / prob);
  return Math.round(american);
}

// ----------------------------------------------------------------------
// Vig + no-vig
// ----------------------------------------------------------------------

/** Bookmaker margin: how much over 100% the two sides sum to. */
export function vig(probA: number, probB: number): number {
  return probA + probB - 1;
}

/** Normalize a two-sided market so the implied probabilities sum to 1. */
export function noVigPair(probA: number, probB: number): { fairA: number; fairB: number } {
  const total = probA + probB;
  if (total <= 0) {
    throw new Error("Cannot compute no-vig fair odds with non-positive total prob");
  }
  return { fairA: probA / total, fairB: probB / total };
}

// ----------------------------------------------------------------------
// Best price
// ----------------------------------------------------------------------

/**
 * For a list of price points (typically all books on the same game/market/side),
 * return the one with the highest payout — i.e., the lowest implied probability.
 */
export function bestPriceAcrossBooks(prices: PricePoint[]): PricePoint {
  if (prices.length === 0) {
    throw new Error("bestPriceAcrossBooks requires at least one PricePoint");
  }
  return prices.reduce((best, p) =>
    americanToImpliedProb(p.odds) < americanToImpliedProb(best.odds) ? p : best
  );
}

// ----------------------------------------------------------------------
// Arbitrage
// ----------------------------------------------------------------------

export interface ArbitragePair {
  combinedImpliedProb: number;
  profitMarginPct: number;
  /** Fractions of total bankroll to stake on each side; sums to 1. */
  stakeFractionA: number;
  stakeFractionB: number;
}

/**
 * Given the best price for each side of a two-sided market across two books,
 * return the arbitrage details if combined implied probability < 1.
 *
 * Stakes are proportional to each side's implied probability — this guarantees
 * the same payout regardless of which side wins.
 */
export function detectArbitragePair(
  sideA: PricePoint,
  sideB: PricePoint
): ArbitragePair | null {
  const probA = americanToImpliedProb(sideA.odds);
  const probB = americanToImpliedProb(sideB.odds);
  const combined = probA + probB;
  if (combined >= 1) return null;
  // We report ROI on stake: stake $1 split optimally, payout is $1/combined
  // regardless of which side wins, profit is (1/combined - 1) =
  // (1 - combined)/combined. This matches what the agent reports as
  // "guaranteed profit on $1,000" in chat math. Some arb calculators use
  // the inefficiency form (1 - combined) instead; both are valid, they
  // differ by `combined` ≈ 0.93 in the band we care about.
  return {
    combinedImpliedProb: combined,
    profitMarginPct: ((1 - combined) / combined) * 100,
    stakeFractionA: probA / combined,
    stakeFractionB: probB / combined,
  };
}
