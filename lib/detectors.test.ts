import { describe, expect, it } from "vitest";
import {
  detectStaleLines,
  detectOutlierPrices,
  detectArbitrage,
  detectOutlierLines,
} from "./detectors";
import { getRecords } from "./dataset";
import type { OddsRecord } from "./types";

// ----------------------------------------------------------------------
// Synthetic fixtures
// ----------------------------------------------------------------------

function makeRecord(over: Partial<OddsRecord>): OddsRecord {
  return {
    game_id: "g1",
    sport: "NBA",
    home_team: "Home",
    away_team: "Away",
    commence_time: "2026-03-20T00:00:00Z",
    sportsbook: "BookA",
    last_updated: "2026-03-19T18:00:00Z",
    markets: {
      spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
      moneyline: { home_odds: -150, away_odds: 130 },
      total: { line: 220, over_odds: -110, under_odds: -110 },
    },
    ...over,
  };
}

// ----------------------------------------------------------------------
// Stale line detector
// ----------------------------------------------------------------------

describe("detectStaleLines", () => {
  it("flags a record significantly behind the per-game median timestamp", () => {
    const records = [
      makeRecord({ sportsbook: "A", last_updated: "2026-03-19T18:00:00Z" }),
      makeRecord({ sportsbook: "B", last_updated: "2026-03-19T18:05:00Z" }),
      makeRecord({ sportsbook: "C", last_updated: "2026-03-19T18:10:00Z" }),
      makeRecord({ sportsbook: "D", last_updated: "2026-03-19T09:00:00Z" }), // 9hr stale
    ];
    const flags = detectStaleLines(records, 60);
    expect(flags).toHaveLength(1);
    expect(flags[0]?.sportsbook).toBe("D");
    expect(flags[0]?.minutesBehindMedian).toBeGreaterThan(60);
  });

  it("does not flag clean records (no false positives)", () => {
    const records = [
      makeRecord({ sportsbook: "A", last_updated: "2026-03-19T18:00:00Z" }),
      makeRecord({ sportsbook: "B", last_updated: "2026-03-19T18:05:00Z" }),
      makeRecord({ sportsbook: "C", last_updated: "2026-03-19T18:10:00Z" }),
      makeRecord({ sportsbook: "D", last_updated: "2026-03-19T18:15:00Z" }),
    ];
    expect(detectStaleLines(records, 60)).toEqual([]);
  });

  it("real dataset: flags PointsBet on Lakers/Celtics (~9hr stale)", () => {
    const flags = detectStaleLines(getRecords(), 60);
    const target = flags.find(
      (f) => f.gameId === "nba_20260320_lal_bos" && f.sportsbook === "PointsBet"
    );
    expect(target).toBeDefined();
    expect(target!.minutesBehindMedian).toBeGreaterThan(60 * 8);
  });

  it("real dataset: flags Caesars on Hawks/Hornets (~10hr stale)", () => {
    const flags = detectStaleLines(getRecords(), 60);
    const target = flags.find(
      (f) => f.gameId === "nba_20260320_atl_cha" && f.sportsbook === "Caesars"
    );
    expect(target).toBeDefined();
  });

  it("real dataset: flags BetRivers on Mavs/Suns (~7hr stale)", () => {
    const flags = detectStaleLines(getRecords(), 60);
    const target = flags.find(
      (f) => f.gameId === "nba_20260320_dal_phx" && f.sportsbook === "BetRivers"
    );
    expect(target).toBeDefined();
  });
});

// ----------------------------------------------------------------------
// Outlier price detector
// ----------------------------------------------------------------------

describe("detectOutlierPrices", () => {
  it("flags a price that's far from the cross-book consensus", () => {
    // 8 books — 7 cluster around -150/+130, one book is way off at -250/+200
    const records = [
      ...["A", "B", "C", "D", "E", "F", "G"].map((book) =>
        makeRecord({
          sportsbook: book,
          markets: {
            spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
            moneyline: { home_odds: -150, away_odds: 130 },
            total: { line: 220, over_odds: -110, under_odds: -110 },
          },
        })
      ),
      makeRecord({
        sportsbook: "H",
        markets: {
          spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
          moneyline: { home_odds: -250, away_odds: 200 },
          total: { line: 220, over_odds: -110, under_odds: -110 },
        },
      }),
    ];
    const flags = detectOutlierPrices(records, 2.5);
    const target = flags.find(
      (f) => f.sportsbook === "H" && f.market === "moneyline"
    );
    expect(target).toBeDefined();
    expect(target!.madZScore).toBeGreaterThanOrEqual(2.5);
  });

  it("does not flag a tightly clustered market", () => {
    const records = ["A", "B", "C", "D", "E", "F", "G", "H"].map((book) =>
      makeRecord({ sportsbook: book })
    );
    expect(detectOutlierPrices(records, 2.5)).toEqual([]);
  });

  it("real dataset: flags BetMGM Bucks/Nuggets ML outlier", () => {
    const flags = detectOutlierPrices(getRecords(), 2.5);
    const target = flags.find(
      (f) =>
        f.gameId === "nba_20260320_den_mil" &&
        f.sportsbook === "BetMGM" &&
        f.market === "moneyline"
    );
    expect(target).toBeDefined();
  });
});

// ----------------------------------------------------------------------
// Outlier line detector (spreads + totals)
// ----------------------------------------------------------------------

describe("detectOutlierLines", () => {
  it("flags a total line that's far from the cross-book consensus", () => {
    // 7 books at 220.0, one at 226.5 — line outlier even though prices are normal
    const records = [
      ...["A", "B", "C", "D", "E", "F", "G"].map((book) =>
        makeRecord({
          sportsbook: book,
          markets: {
            spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
            moneyline: { home_odds: -150, away_odds: 130 },
            total: { line: 220, over_odds: -110, under_odds: -110 },
          },
        })
      ),
      makeRecord({
        sportsbook: "H",
        markets: {
          spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
          moneyline: { home_odds: -150, away_odds: 130 },
          total: { line: 226.5, over_odds: -110, under_odds: -110 },
        },
      }),
    ];
    const flags = detectOutlierLines(records, 2.0);
    const target = flags.find((f) => f.sportsbook === "H" && f.market === "total");
    expect(target).toBeDefined();
    expect(target!.lineDeviation).toBeGreaterThanOrEqual(2);
  });

  it("does not flag normal line variation (e.g. 217.0 vs 217.5 vs 218.0)", () => {
    const records = [
      makeRecord({
        sportsbook: "A",
        markets: {
          spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
          moneyline: { home_odds: -150, away_odds: 130 },
          total: { line: 217, over_odds: -110, under_odds: -110 },
        },
      }),
      makeRecord({
        sportsbook: "B",
        markets: {
          spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
          moneyline: { home_odds: -150, away_odds: 130 },
          total: { line: 217.5, over_odds: -110, under_odds: -110 },
        },
      }),
      makeRecord({
        sportsbook: "C",
        markets: {
          spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
          moneyline: { home_odds: -150, away_odds: 130 },
          total: { line: 218, over_odds: -110, under_odds: -110 },
        },
      }),
    ];
    expect(detectOutlierLines(records, 2.0)).toEqual([]);
  });

  it("real dataset: flags Caesars POR/UTA total at 223.5 (consensus 217)", () => {
    const flags = detectOutlierLines(getRecords(), 2.0);
    const target = flags.find(
      (f) =>
        f.gameId === "nba_20260320_por_uta" &&
        f.sportsbook === "Caesars" &&
        f.market === "total"
    );
    expect(target).toBeDefined();
    expect(target!.line).toBe(223.5);
    expect(target!.lineDeviation).toBeGreaterThan(5);
  });

  it("ignores moneyline market (lines only apply to spread/total)", () => {
    const records = ["A", "B", "C"].map((book) => makeRecord({ sportsbook: book }));
    const flags = detectOutlierLines(records, 0.5);
    // Type-level: OutlierLineFlag.market is "spread" | "total", excluded at compile time.
    // Runtime check: every flag's market is one of the allowed two.
    expect(flags.every((f) => f.market === "spread" || f.market === "total")).toBe(true);
  });
});

// ----------------------------------------------------------------------
// Arbitrage detector
// ----------------------------------------------------------------------

describe("detectArbitrage", () => {
  it("flags a true cross-book arb on moneyline", () => {
    const records = [
      makeRecord({
        sportsbook: "BookA",
        markets: {
          spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
          moneyline: { home_odds: +120, away_odds: -200 }, // home best at A
          total: { line: 220, over_odds: -110, under_odds: -110 },
        },
      }),
      makeRecord({
        sportsbook: "BookB",
        markets: {
          spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
          moneyline: { home_odds: -200, away_odds: +110 }, // away best at B
          total: { line: 220, over_odds: -110, under_odds: -110 },
        },
      }),
    ];
    const flags = detectArbitrage(records);
    const ml = flags.find((f) => f.market === "moneyline");
    expect(ml).toBeDefined();
    expect(ml!.profitMarginPct).toBeGreaterThan(0);
    expect(ml!.bookA.sportsbook).toBe("BookA");
    expect(ml!.bookB.sportsbook).toBe("BookB");
  });

  it("does not flag a normal vig'd market", () => {
    const records = ["A", "B", "C"].map((book) => makeRecord({ sportsbook: book }));
    expect(detectArbitrage(records)).toEqual([]);
  });

  it("ignores records flagged as stale (avoids false arbs from old prices)", () => {
    const records = [
      makeRecord({
        sportsbook: "FreshA",
        last_updated: "2026-03-19T18:00:00Z",
        markets: {
          spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
          moneyline: { home_odds: -150, away_odds: 130 },
          total: { line: 220, over_odds: -110, under_odds: -110 },
        },
      }),
      makeRecord({
        sportsbook: "FreshB",
        last_updated: "2026-03-19T18:00:00Z",
        markets: {
          spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
          moneyline: { home_odds: -150, away_odds: 130 },
          total: { line: 220, over_odds: -110, under_odds: -110 },
        },
      }),
      // 12hr stale book with way-off prices that would create a fake arb
      makeRecord({
        sportsbook: "StaleC",
        last_updated: "2026-03-19T06:00:00Z",
        markets: {
          spread: { home_line: -3, home_odds: -110, away_line: 3, away_odds: -110 },
          moneyline: { home_odds: +200, away_odds: -150 },
          total: { line: 220, over_odds: -110, under_odds: -110 },
        },
      }),
    ];
    const flags = detectArbitrage(records, { excludeStaleMinutes: 60 });
    expect(
      flags.find(
        (f) => f.bookA.sportsbook === "StaleC" || f.bookB.sportsbook === "StaleC"
      )
    ).toBeUndefined();
  });
});
