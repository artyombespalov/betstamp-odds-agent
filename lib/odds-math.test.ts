import { describe, expect, it } from "vitest";
import {
  americanToImpliedProb,
  impliedProbToAmerican,
  bestPriceAcrossBooks,
  noVigPair,
  detectArbitragePair,
  vig,
} from "./odds-math";
import type { PricePoint } from "./types";

const APPROX = 1e-4;

describe("americanToImpliedProb", () => {
  it.each([
    [-150, 0.6],
    [-110, 0.5238],
    [-200, 0.6667],
    [+200, 0.3333],
    [+100, 0.5],
    [-100, 0.5],
    [+150, 0.4],
    [+196, 0.3378],
  ])("converts %d to ~%f", (odds, expected) => {
    expect(americanToImpliedProb(odds)).toBeCloseTo(expected, 3);
  });

  it("throws on zero odds", () => {
    expect(() => americanToImpliedProb(0)).toThrow();
  });

  it("throws on non-finite odds", () => {
    expect(() => americanToImpliedProb(NaN)).toThrow();
    expect(() => americanToImpliedProb(Infinity)).toThrow();
  });
});

describe("impliedProbToAmerican", () => {
  it.each([
    [0.6, -150],
    [0.5, -100],
    [0.3333, +200],
    [0.4, +150],
  ])("converts ~%f to %d", (prob, expected) => {
    expect(impliedProbToAmerican(prob)).toBe(expected);
  });

  it("rejects probabilities outside (0, 1)", () => {
    expect(() => impliedProbToAmerican(0)).toThrow();
    expect(() => impliedProbToAmerican(1)).toThrow();
    expect(() => impliedProbToAmerican(-0.1)).toThrow();
    expect(() => impliedProbToAmerican(1.5)).toThrow();
  });

  it("round-trips for a range of American odds", () => {
    // Note: ±100 both represent 0.5 implied prob. Function canonicalizes to -100.
    for (const odds of [-300, -200, -150, -110, +110, +150, +200, +300]) {
      const prob = americanToImpliedProb(odds);
      expect(impliedProbToAmerican(prob)).toBe(odds);
    }
  });

  it("canonicalizes p=0.5 to -100", () => {
    expect(impliedProbToAmerican(0.5)).toBe(-100);
  });
});

describe("vig", () => {
  it("computes -110/-110 vig at ~4.76%", () => {
    const v = vig(americanToImpliedProb(-110), americanToImpliedProb(-110));
    expect(v).toBeCloseTo(0.0476, 3);
  });

  it("returns ~0 for a fair market", () => {
    expect(vig(0.5, 0.5)).toBeCloseTo(0, 6);
  });

  it("can be negative for an arbitrage market", () => {
    expect(vig(0.49, 0.49)).toBeLessThan(0);
  });
});

describe("noVigPair", () => {
  it("normalizes -110/-110 to 0.5/0.5", () => {
    const { fairA, fairB } = noVigPair(
      americanToImpliedProb(-110),
      americanToImpliedProb(-110)
    );
    expect(fairA).toBeCloseTo(0.5, 6);
    expect(fairB).toBeCloseTo(0.5, 6);
    expect(fairA + fairB).toBeCloseTo(1, 6);
  });

  it("preserves the favorite", () => {
    const { fairA, fairB } = noVigPair(
      americanToImpliedProb(-200),
      americanToImpliedProb(+170)
    );
    expect(fairA).toBeGreaterThan(0.5);
    expect(fairB).toBeLessThan(0.5);
    expect(fairA + fairB).toBeCloseTo(1, 6);
  });
});

const make = (sportsbook: string, odds: number): PricePoint => ({
  game_id: "g1",
  sportsbook,
  market: "moneyline",
  side: "home",
  odds,
  line: null,
  last_updated: "2026-03-19T18:00:00Z",
});

describe("bestPriceAcrossBooks", () => {
  it("picks the highest payout (lowest implied prob) per side", () => {
    const points = [make("A", -150), make("B", -120), make("C", -110)];
    const best = bestPriceAcrossBooks(points);
    expect(best.sportsbook).toBe("C");
  });

  it("handles positive vs negative odds correctly", () => {
    // +110 (47.6% implied) is a worse payout than +150 (40% implied)
    const points = [make("A", +110), make("B", +150)];
    const best = bestPriceAcrossBooks(points);
    expect(best.sportsbook).toBe("B");
  });

  it("throws on empty input", () => {
    expect(() => bestPriceAcrossBooks([])).toThrow();
  });
});

describe("detectArbitragePair", () => {
  it("flags a true arb (combined implied prob < 1)", () => {
    // Side A at +120 (45.45%) + Side B at +110 (47.62%) = 93.07% → arb
    const sideA: PricePoint = {
      ...make("BookA", +120),
      side: "home",
    };
    const sideB: PricePoint = {
      ...make("BookB", +110),
      side: "away",
    };
    const arb = detectArbitragePair(sideA, sideB);
    expect(arb).not.toBeNull();
    expect(arb!.combinedImpliedProb).toBeLessThan(1);
    expect(arb!.profitMarginPct).toBeGreaterThan(0);
  });

  it("returns null when prices sum to >= 1", () => {
    const sideA: PricePoint = { ...make("BookA", -150), side: "home" };
    const sideB: PricePoint = { ...make("BookB", -150), side: "away" };
    expect(detectArbitragePair(sideA, sideB)).toBeNull();
  });

  it("computes correct stake split for an arb", () => {
    const sideA: PricePoint = { ...make("BookA", +120), side: "home" };
    const sideB: PricePoint = { ...make("BookB", +110), side: "away" };
    const arb = detectArbitragePair(sideA, sideB)!;
    // Stakes proportional to implied probabilities; should sum to 1.0
    expect(arb.stakeFractionA + arb.stakeFractionB).toBeCloseTo(1, 6);
    // Larger implied prob → larger stake
    if (americanToImpliedProb(sideA.odds) > americanToImpliedProb(sideB.odds)) {
      expect(arb.stakeFractionA).toBeGreaterThan(arb.stakeFractionB);
    } else {
      expect(arb.stakeFractionB).toBeGreaterThan(arb.stakeFractionA);
    }
  });

  it("reports ROI-on-stake profit margin (matches $81.23 / $1000 = 8.12% for the DEN/MIL arb)", () => {
    // Pinned against the live agent example in the DEVLOG: PointsBet -121 + BetMGM +165
    // → combined implied ≈ 0.9249 → $1 stake split returns $1/0.9249 ≈ $1.0812 → 8.12% ROI
    const sideA: PricePoint = { ...make("PointsBet", -121), side: "home" };
    const sideB: PricePoint = { ...make("BetMGM", +165), side: "away" };
    const arb = detectArbitragePair(sideA, sideB)!;
    expect(arb.combinedImpliedProb).toBeCloseTo(0.9249, 3);
    expect(arb.profitMarginPct).toBeCloseTo(8.12, 1);
    // Sanity: stake-split-derived per-outcome payout equals 1 + profit
    const payoutA = arb.stakeFractionA * (1 + 100 / Math.abs(sideA.odds));
    const payoutB = arb.stakeFractionB * (1 + sideB.odds / 100);
    expect(payoutA).toBeCloseTo(payoutB, 2);
    expect(payoutA - 1).toBeCloseTo(arb.profitMarginPct / 100, 2);
  });
});
