import { describe, expect, it } from "vitest";
import { listGames, rankBooksByVig, summarizeGameMarket } from "./aggregate";
import { getRecords } from "./dataset";

describe("listGames", () => {
  it("returns one entry per unique game with team metadata", () => {
    const games = listGames();
    expect(games).toHaveLength(10);
    const lakers = games.find((g) => g.gameId === "nba_20260320_lal_bos");
    expect(lakers).toMatchObject({
      homeTeam: "Boston Celtics",
      awayTeam: "Los Angeles Lakers",
    });
  });
});

describe("summarizeGameMarket", () => {
  it("computes consensus + best price per side for a real moneyline market", () => {
    const summary = summarizeGameMarket(getRecords(), "nba_20260320_lal_bos", "moneyline");
    expect(summary).not.toBeNull();
    if (!summary || summary.market === "total") throw new Error("expected moneyline summary");
    expect(summary.bookCount).toBe(8);
    expect(summary.sides.home.bestBook).toBeDefined();
    expect(summary.sides.away.bestBook).toBeDefined();
    expect(
      summary.sides.home.noVigFairProb + summary.sides.away.noVigFairProb
    ).toBeCloseTo(1, 4);
  });

  it("returns null for an unknown game", () => {
    expect(summarizeGameMarket(getRecords(), "nope", "moneyline")).toBeNull();
  });
});

describe("rankBooksByVig", () => {
  it("returns a sorted list of books by mean vig (lowest first)", () => {
    const ranking = rankBooksByVig(getRecords());
    expect(ranking.length).toBeGreaterThan(0);
    for (let i = 1; i < ranking.length; i++) {
      expect(ranking[i]!.meanVig).toBeGreaterThanOrEqual(ranking[i - 1]!.meanVig);
    }
  });

  it("Pinnacle is among the top-3 lowest-vig books (it's a sharp book)", () => {
    const ranking = rankBooksByVig(getRecords());
    const top3 = ranking.slice(0, 3).map((r) => r.sportsbook);
    expect(top3).toContain("Pinnacle");
  });
});
