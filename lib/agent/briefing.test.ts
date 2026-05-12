import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import { BriefingNotSubmittedError, runBriefing, runBriefingStream, type BriefingEvent } from "./briefing";
import type { BriefingPayloadType } from "./briefing-schema";

// ----------------------------------------------------------------------
// Mock helpers — minimal Anthropic Message factories
// ----------------------------------------------------------------------

function textMessage(text: string): Message {
  return {
    id: `msg_${Math.random()}`,
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-6",
    content: [{ type: "text", text, citations: null }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 50 },
  } as unknown as Message;
}

function toolUseMessage(name: string, input: unknown, id = "toolu_1"): Message {
  return {
    id: `msg_${Math.random()}`,
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-6",
    content: [{ type: "tool_use", id, name, input }],
    stop_reason: "tool_use",
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 30 },
  } as unknown as Message;
}

function makeMockClient(responses: Message[]): Anthropic {
  let call = 0;
  return {
    messages: {
      create: vi.fn().mockImplementation(async () => {
        const next = responses[call++];
        if (!next) throw new Error("Mock ran out of responses");
        return next;
      }),
    },
  } as unknown as Anthropic;
}

// ----------------------------------------------------------------------
// A valid briefing payload (passes schema validation)
// ----------------------------------------------------------------------

const VALID_PAYLOAD: BriefingPayloadType = {
  overview:
    "10 NBA games on tonight's slate. Spreads cluster within 1 point across books; some books appear stale.",
  anomalies: [
    {
      kind: "stale_line",
      headline: "PointsBet's Lakers/Celtics line is 9 hours old",
      detail:
        "find_stale_lines flagged PointsBet on nba_20260320_lal_bos with last_updated 9 hours behind the game median.",
      severity: "high",
      confidence: 0.95,
      affected_game_id: "nba_20260320_lal_bos",
      affected_sportsbook: "PointsBet",
    },
  ],
  top_values: [
    {
      headline: "Best home line on Lakers/Celtics: Pinnacle at -211",
      rationale:
        "get_market_summary shows Pinnacle as the best book for the home side at -211 vs consensus around -218.",
      game_id: "nba_20260320_lal_bos",
      market: "moneyline",
      side: "home",
      sportsbook: "Pinnacle",
      odds: -211,
      confidence: 0.8,
    },
  ],
  sportsbook_rankings: [
    { sportsbook: "Pinnacle", rank: 1, mean_vig_pct: 2.4 },
    { sportsbook: "BetMGM", rank: 2, mean_vig_pct: 4.1 },
  ],
  caveats: ["Several anomalies tied to stale lines — verify before acting."],
};

// ----------------------------------------------------------------------
// Tests
// ----------------------------------------------------------------------

describe("runBriefing", () => {
  it("returns the validated payload when the agent submits a valid briefing", async () => {
    const client = makeMockClient([
      toolUseMessage("submit_briefing", VALID_PAYLOAD, "toolu_brief"),
      textMessage("Briefing submitted."),
    ]);
    const result = await runBriefing({ client });
    expect(result.payload.overview).toContain("10 NBA games");
    expect(result.payload.anomalies).toHaveLength(1);
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]?.name).toBe("submit_briefing");
  });

  it("captures any read-tool calls the agent made before submitting", async () => {
    const client = makeMockClient([
      toolUseMessage("list_games", {}, "toolu_lg"),
      toolUseMessage("submit_briefing", VALID_PAYLOAD, "toolu_brief"),
      textMessage("Done."),
    ]);
    const result = await runBriefing({ client });
    const names = result.toolCalls.map((c) => c.name);
    expect(names).toEqual(["list_games", "submit_briefing"]);
  });

  it("throws BriefingNotSubmittedError if the agent never calls submit_briefing", async () => {
    const client = makeMockClient([textMessage("I will not submit a briefing.")]);
    await expect(runBriefing({ client })).rejects.toBeInstanceOf(BriefingNotSubmittedError);
  });

  it("throws BriefingNotSubmittedError if the payload fails schema validation", async () => {
    const client = makeMockClient([
      toolUseMessage("submit_briefing", { overview: "too short" }, "toolu_bad"),
      textMessage("oops"),
    ]);
    await expect(runBriefing({ client })).rejects.toBeInstanceOf(BriefingNotSubmittedError);
  });

  it("accepts the first valid submission when the agent submits twice (lenient)", async () => {
    const client = makeMockClient([
      toolUseMessage("submit_briefing", VALID_PAYLOAD, "toolu_b1"),
      toolUseMessage("submit_briefing", VALID_PAYLOAD, "toolu_b2"),
      textMessage("done"),
    ]);
    const result = await runBriefing({ client });
    expect(result.payload.overview).toContain("10 NBA games");
    // Both submissions were captured in the trace, but extractBriefing returned the first valid.
    expect(result.toolCalls.filter((c) => c.name === "submit_briefing")).toHaveLength(2);
  });
});

// ----------------------------------------------------------------------
// Streaming
// ----------------------------------------------------------------------

interface StreamConfig {
  textDeltas: string[];
  finalMessage: Message;
}

function makeStreamingClient(streams: StreamConfig[]): Anthropic {
  let call = 0;
  return {
    messages: {
      stream: vi.fn().mockImplementation(() => {
        const cfg = streams[call++];
        if (!cfg) throw new Error("Mock ran out of streams");
        return {
          [Symbol.asyncIterator]: async function* () {
            for (const text of cfg.textDeltas) {
              yield { type: "content_block_delta", delta: { type: "text_delta", text } };
            }
          },
          finalMessage: async () => cfg.finalMessage,
        };
      }),
    },
  } as unknown as Anthropic;
}

async function collectBriefing(
  gen: AsyncGenerator<BriefingEvent, void, void>
): Promise<BriefingEvent[]> {
  const events: BriefingEvent[] = [];
  for await (const event of gen) events.push(event);
  return events;
}

describe("runBriefingStream", () => {
  it("yields agent events plus a final `briefing` event with the validated payload", async () => {
    const client = makeStreamingClient([
      { textDeltas: [], finalMessage: toolUseMessage("submit_briefing", VALID_PAYLOAD, "toolu_b") },
      { textDeltas: ["Done."], finalMessage: textMessage("Done.") },
    ]);
    const events = await collectBriefing(runBriefingStream({ client }));
    const briefingEvent = events.find((e) => e.type === "briefing");
    expect(briefingEvent).toBeDefined();
    if (briefingEvent && briefingEvent.type === "briefing") {
      expect(briefingEvent.payload.overview).toContain("10 NBA games");
    }
  });

  it("yields an error event if the agent finishes without submitting a briefing", async () => {
    const client = makeStreamingClient([
      { textDeltas: ["No briefing."], finalMessage: textMessage("No briefing.") },
    ]);
    const events = await collectBriefing(runBriefingStream({ client }));
    const errEvent = events.find((e) => e.type === "error");
    expect(errEvent).toBeDefined();
    if (errEvent && errEvent.type === "error") {
      expect(errEvent.error.code).toBe("BRIEFING_NOT_SUBMITTED");
    }
  });
});
