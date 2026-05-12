import { describe, expect, it } from "vitest";
import {
  CHAT_FALLBACK_SUGGESTIONS,
  filterUnusedSuggestions,
  suggestionsFromBriefing,
} from "./suggestions";
import type { BriefingPayloadType } from "@/lib/agent/briefing-schema";

const BRIEFING: BriefingPayloadType = {
  overview:
    "Ten NBA games tonight with multiple stale lines and a high-confidence arb on DEN/MIL.",
  anomalies: [
    {
      kind: "arbitrage",
      headline: "DEN/MIL arb at 8.1%",
      detail: "find_arbitrage flagged the BetMGM/PointsBet pair.",
      severity: "high",
      confidence: 0.35,
      affected_sportsbook: "BetMGM",
    },
    {
      kind: "stale_line",
      headline: "Caesars ATL/CHA is 618 minutes stale",
      detail: "find_stale_lines flagged Caesars at 618 min behind median.",
      severity: "high",
      confidence: 0.92,
      affected_sportsbook: "Caesars",
    },
  ],
  top_values: [
    {
      headline: "MIA Heat spread at bet365 -104",
      rationale: "find_outlier_prices flagged bet365 at z=10.49.",
      game_id: "nba_20260320_mia_phi",
      market: "spread",
      side: "away",
      sportsbook: "bet365",
      odds: -104,
      confidence: 0.78,
    },
  ],
  sportsbook_rankings: [
    { sportsbook: "Pinnacle", rank: 1, mean_vig_pct: 4.19 },
    { sportsbook: "DraftKings", rank: 8, mean_vig_pct: 4.82 },
  ],
  caveats: ["Static snapshot — verify live before acting."],
};

describe("suggestionsFromBriefing", () => {
  it("returns fallback list when no briefing", () => {
    expect(suggestionsFromBriefing(null)).toEqual(CHAT_FALLBACK_SUGGESTIONS);
  });

  it("includes a 'Why did you flag X?' chip for each flagged book", () => {
    const pool = suggestionsFromBriefing(BRIEFING);
    expect(pool).toContain("Why did you flag BetMGM?");
    expect(pool).toContain("Why did you flag Caesars?");
  });

  it("includes an arbitrage drill-down when arbs exist", () => {
    expect(suggestionsFromBriefing(BRIEFING)).toContain("Show me the full arbitrage math");
  });

  it("includes a compare-two-books chip using highest and lowest ranked", () => {
    expect(suggestionsFromBriefing(BRIEFING)).toContain("Compare Pinnacle and DraftKings on vig");
  });

  it("includes the methodology chip", () => {
    expect(suggestionsFromBriefing(BRIEFING)).toContain("Explain no-vig fair price");
  });
});

describe("filterUnusedSuggestions", () => {
  it("drops suggestions matching previous user messages (case + punctuation insensitive)", () => {
    const pool = [
      "Why did you flag BetMGM?",
      "Show me the full arbitrage math",
      "Which sportsbook should I avoid tonight?",
    ];
    const userMessages = ["why did you flag betmgm"];
    const out = filterUnusedSuggestions(pool, userMessages);
    expect(out).not.toContain("Why did you flag BetMGM?");
    expect(out).toContain("Show me the full arbitrage math");
  });

  it("caps the output to `take`", () => {
    const pool = ["a", "b", "c", "d", "e", "f"];
    expect(filterUnusedSuggestions(pool, [], 3)).toEqual(["a", "b", "c"]);
  });

  it("returns all when no matches and pool fits the cap", () => {
    expect(filterUnusedSuggestions(["a", "b"], ["c"], 4)).toEqual(["a", "b"]);
  });
});
