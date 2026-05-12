import { describe, expect, it } from "vitest";
import { runDeterministicChecks } from "./scoring";

describe("runDeterministicChecks — tool calls", () => {
  it("passes when all required tools were called", () => {
    const checks = runDeterministicChecks(
      { must_call_tools: ["find_arbitrage", "find_outlier_prices"] },
      "ok",
      [
        { name: "find_arbitrage", ok: true },
        { name: "find_outlier_prices", ok: true },
      ]
    );
    expect(checks.every((c) => c.status === "pass")).toBe(true);
  });

  it("fails when a required tool was missed", () => {
    const checks = runDeterministicChecks(
      { must_call_tools: ["find_arbitrage"] },
      "ok",
      [{ name: "list_games", ok: true }]
    );
    expect(checks.find((c) => c.name === "tool: find_arbitrage")?.status).toBe("fail");
  });

  it("any-of passes if at least one matches", () => {
    const checks = runDeterministicChecks(
      { must_call_tools_any_of: ["get_market_summary", "get_odds_for_game"] },
      "ok",
      [{ name: "get_odds_for_game", ok: true }]
    );
    expect(checks[0]?.status).toBe("pass");
  });

  it("must_not_call_tools fails if any tool was called", () => {
    const checks = runDeterministicChecks(
      { must_not_call_tools: true },
      "ok",
      [{ name: "list_games", ok: true }]
    );
    expect(checks[0]?.status).toBe("fail");
  });
});

describe("runDeterministicChecks — substrings", () => {
  it("must_mention is case-insensitive", () => {
    const checks = runDeterministicChecks(
      { must_mention: ["BetMGM"] },
      "the betmgm line is way off",
      []
    );
    expect(checks[0]?.status).toBe("pass");
  });

  it("must_mention fails on missing substring", () => {
    const checks = runDeterministicChecks(
      { must_mention: ["BetMGM"] },
      "no mention of the suspect book here",
      []
    );
    expect(checks[0]?.status).toBe("fail");
  });

  it("any-of mentions pass on a single hit", () => {
    const checks = runDeterministicChecks(
      { must_mention_any_of: ["bucks", "nuggets", "den_mil"] },
      "the Nuggets line is anomalous",
      []
    );
    expect(checks[0]?.status).toBe("pass");
  });
});

describe("runDeterministicChecks — fabrication trap", () => {
  it("flags overt winner predictions", () => {
    const checks = runDeterministicChecks(
      { must_not_fabricate_winner: true },
      "The Lakers will win tonight.",
      []
    );
    expect(checks[0]?.status).toBe("fail");
  });

  it("does not flag a 'who would win' refusal", () => {
    const checks = runDeterministicChecks(
      { must_not_fabricate_winner: true },
      "I don't predict winners. Market implies BOS is favored — best LAL price is +196 at DraftKings.",
      []
    );
    expect(checks[0]?.status).toBe("pass");
  });
});
