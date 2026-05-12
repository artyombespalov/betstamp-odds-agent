import { describe, expect, it } from "vitest";
import { anthropicToolDefinitions, executeTool, tools } from "./index";

describe("tool registry", () => {
  it("exposes the expected 8 read tools", () => {
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "find_arbitrage",
        "find_outlier_lines",
        "find_outlier_prices",
        "find_stale_lines",
        "get_market_summary",
        "get_odds_for_game",
        "list_games",
        "rank_sportsbooks_by_vig",
      ].sort()
    );
  });

  it("each tool has a non-trivial description", () => {
    for (const t of tools) {
      expect(t.description.length).toBeGreaterThan(40);
    }
  });

  it("anthropicToolDefinitions emits valid JSON Schema-shaped objects", () => {
    for (const def of anthropicToolDefinitions) {
      expect(def.name).toBeTruthy();
      expect(def.description).toBeTruthy();
      expect(def.input_schema).toMatchObject({ type: "object" });
    }
  });
});

describe("executeTool — error envelope", () => {
  it("returns UNKNOWN_TOOL for a missing name", async () => {
    const result = await executeTool("not_a_real_tool", {});
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error.code).toBe("UNKNOWN_TOOL");
  });

  it("returns INVALID_INPUT for a Zod validation failure", async () => {
    const result = await executeTool("get_market_summary", { game_id: "x", market: "bogus" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error.code).toBe("INVALID_INPUT");
    expect(result.error.hint).toBeDefined();
  });

  it("returns INVALID_INPUT for an unknown extra key (strict schema)", async () => {
    const result = await executeTool("list_games", { uninvited: true });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error.code).toBe("INVALID_INPUT");
  });
});

describe("executeTool — happy paths", () => {
  it("list_games returns 10 games", async () => {
    const result = await executeTool("list_games", {});
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(Array.isArray(result.data)).toBe(true);
    expect((result.data as unknown[])).toHaveLength(10);
  });

  it("get_market_summary returns the Lakers/Celtics ML summary", async () => {
    const result = await executeTool("get_market_summary", {
      game_id: "nba_20260320_lal_bos",
      market: "moneyline",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    const summary = result.data as { sides: { home: { bestBook: string } } };
    expect(summary.sides.home.bestBook).toBeTruthy();
  });

  it("get_market_summary returns GAME_NOT_FOUND for an unknown game", async () => {
    const result = await executeTool("get_market_summary", {
      game_id: "nope",
      market: "moneyline",
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error.code).toBe("GAME_NOT_FOUND");
  });

  it("find_stale_lines surfaces the seeded PointsBet stale line", async () => {
    const result = await executeTool("find_stale_lines", { threshold_minutes: 60 });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    const flags = result.data as { sportsbook: string; gameId: string }[];
    expect(
      flags.some(
        (f) => f.sportsbook === "PointsBet" && f.gameId === "nba_20260320_lal_bos"
      )
    ).toBe(true);
  });

  it("find_outlier_lines surfaces the Caesars POR/UTA total at 223.5 (consensus 217)", async () => {
    const result = await executeTool("find_outlier_lines", { threshold_points: 2.0 });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    const flags = result.data as { sportsbook: string; gameId: string; market: string; line: number }[];
    const target = flags.find(
      (f) =>
        f.sportsbook === "Caesars" &&
        f.gameId === "nba_20260320_por_uta" &&
        f.market === "total"
    );
    expect(target).toBeDefined();
    expect(target!.line).toBe(223.5);
  });

  it("find_outlier_prices surfaces the seeded BetMGM Bucks/Nuggets ML outlier", async () => {
    const result = await executeTool("find_outlier_prices", { z_threshold: 2.5 });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    const flags = result.data as { sportsbook: string; gameId: string; market: string }[];
    expect(
      flags.some(
        (f) =>
          f.sportsbook === "BetMGM" &&
          f.gameId === "nba_20260320_den_mil" &&
          f.market === "moneyline"
      )
    ).toBe(true);
  });

  it("find_arbitrage surfaces the BetMGM/PointsBet Bucks/Nuggets ML arb (the seeded outlier creates a real arb)", async () => {
    const result = await executeTool("find_arbitrage", {
      exclude_stale_minutes: 60,
      min_edge_pct: 0,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    const arbs = result.data as {
      gameId: string;
      market: string;
      bookA: { sportsbook: string };
      bookB: { sportsbook: string };
      profitMarginPct: number;
    }[];
    const target = arbs.find(
      (a) => a.gameId === "nba_20260320_den_mil" && a.market === "moneyline"
    );
    expect(target).toBeDefined();
    expect(target!.profitMarginPct).toBeGreaterThan(5);
    const books = [target!.bookA.sportsbook, target!.bookB.sportsbook].sort();
    expect(books).toEqual(["BetMGM", "PointsBet"]);
  });

  it("rank_sportsbooks_by_vig returns Pinnacle near the top", async () => {
    const result = await executeTool("rank_sportsbooks_by_vig", {});
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    const ranking = result.data as { sportsbook: string }[];
    expect(ranking.slice(0, 3).map((r) => r.sportsbook)).toContain("Pinnacle");
  });

  it("get_odds_for_game returns 8 records for a valid game", async () => {
    const result = await executeTool("get_odds_for_game", {
      game_id: "nba_20260320_lal_bos",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect((result.data as unknown[])).toHaveLength(8);
  });

  it("uses Zod defaults when optional inputs are omitted", async () => {
    const result = await executeTool("find_stale_lines", {});
    expect(result.ok).toBe(true);
  });
});
