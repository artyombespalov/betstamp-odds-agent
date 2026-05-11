import { z } from "zod";
import { listGames } from "../aggregate";
import { ok, type ToolDefinition } from "./types";

const inputSchema = z.object({}).strict();

export const listGamesTool: ToolDefinition<z.infer<typeof inputSchema>, ReturnType<typeof listGames>> = {
  name: "list_games",
  description:
    "Return a compact index of every game in the dataset (game_id, teams, " +
    "commence time, book count). Use this first to orient yourself before " +
    "drilling into a specific game.",
  inputSchema,
  handler: () => ok(listGames()),
};
