import { z } from "zod";
import { getRecords } from "../dataset";
import { err, ok, type ToolDefinition } from "./types";
import type { OddsRecord } from "../types";

const inputSchema = z
  .object({
    game_id: z.string().min(1).describe("The game_id from list_games."),
  })
  .strict();

type Input = z.infer<typeof inputSchema>;

export const getOddsForGameTool: ToolDefinition<Input, OddsRecord[]> = {
  name: "get_odds_for_game",
  description:
    "Return the raw odds matrix for one game (spread, moneyline, total for " +
    "every sportsbook). Use sparingly — get_market_summary is usually more " +
    "useful. Reach for this only when you need to compare full per-book rows " +
    "or quote a specific book's exact line.",
  inputSchema,
  handler: ({ game_id }) => {
    const records = getRecords().filter((r) => r.game_id === game_id);
    if (records.length === 0) {
      return err(
        "GAME_NOT_FOUND",
        `No game found with id "${game_id}".`,
        "Call list_games to see valid game_ids."
      );
    }
    return ok(records);
  },
};
