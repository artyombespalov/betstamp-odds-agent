import { z } from "zod";
import { rankBooksByVig, type BookRanking } from "../aggregate";
import { ok, type ToolDefinition } from "./types";

const inputSchema = z.object({}).strict();

export const rankSportsbooksByVigTool: ToolDefinition<z.infer<typeof inputSchema>, BookRanking[]> = {
  name: "rank_sportsbooks_by_vig",
  description:
    "Rank every sportsbook in the dataset by mean vig (lowest first). " +
    "Lower vig = better prices on average for the bettor. Use this to " +
    "answer 'which books should I prefer?' or 'which books charge the " +
    "most margin?'. Note: low vig is a price-quality signal; it does NOT " +
    "imply a book accepts professional bettors.",
  inputSchema,
  handler: () => ok(rankBooksByVig()),
};
