import { z } from "zod";
import { summarizeGameMarket, type MarketSummary } from "../aggregate";
import { getRecords } from "../dataset";
import { err, ok, type ToolDefinition } from "./types";

const inputSchema = z
  .object({
    game_id: z.string().min(1).describe("The game_id from list_games (e.g. nba_20260320_lal_bos)."),
    market: z.enum(["spread", "moneyline", "total"]).describe("Which market to summarize."),
  })
  .strict();

type Input = z.infer<typeof inputSchema>;

export const getMarketSummaryTool: ToolDefinition<Input, MarketSummary> = {
  name: "get_market_summary",
  description:
    "For a specific game and market, return: per-side best book and odds, " +
    "median implied probability, no-vig consensus fair probability, and the " +
    "mean vig charged across the books. The workhorse — call this whenever " +
    "you need 'where's the best price' or 'what's the fair line'.",
  inputSchema,
  handler: ({ game_id, market }) => {
    const summary = summarizeGameMarket(getRecords(), game_id, market);
    if (!summary) {
      return err(
        "GAME_NOT_FOUND",
        `No game found with id "${game_id}".`,
        "Call list_games to see valid game_ids."
      );
    }
    return ok(summary);
  },
};
