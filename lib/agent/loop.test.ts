import { describe, expect, it, vi } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import { AgentLoopError, runAgent, runAgentStream, type AgentEvent } from "./loop";

// ----------------------------------------------------------------------
// Mock helpers
// ----------------------------------------------------------------------

function textMessage(text: string, stop_reason: Message["stop_reason"] = "end_turn"): Message {
  return {
    id: `msg_${Math.random()}`,
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-6",
    content: [{ type: "text", text, citations: null }],
    stop_reason,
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

async function collect(gen: AsyncGenerator<AgentEvent, void, void>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of gen) events.push(event);
  return events;
}

// ----------------------------------------------------------------------
// runAgent (non-streaming)
// ----------------------------------------------------------------------

describe("runAgent", () => {
  it("returns immediately if the model finishes on the first turn", async () => {
    const client = makeMockClient([textMessage("Hello, analyst.")]);
    const result = await runAgent({
      systemPrompt: "you are a test agent",
      messages: [{ role: "user", content: "ping" }],
      client,
    });
    expect(result.text).toBe("Hello, analyst.");
    expect(result.toolCalls).toHaveLength(0);
    expect(result.iterations).toBe(1);
    expect(result.stopReason).toBe("end_turn");
  });

  it("dispatches a tool call, feeds the result back, then finishes", async () => {
    const client = makeMockClient([
      toolUseMessage("list_games", {}, "toolu_lg"),
      textMessage("There are 10 games on the slate."),
    ]);
    const result = await runAgent({
      systemPrompt: "you are a test agent",
      messages: [{ role: "user", content: "How many games today?" }],
      client,
    });
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]?.name).toBe("list_games");
    expect(result.toolCalls[0]?.result.ok).toBe(true);
    expect(result.text).toContain("10 games");
    expect(result.iterations).toBe(2);
  });

  it("forwards tool errors to the model in the next turn", async () => {
    const client = makeMockClient([
      toolUseMessage("get_market_summary", { game_id: "nope", market: "moneyline" }, "toolu_err"),
      textMessage("That game ID isn't in the dataset."),
    ]);
    const result = await runAgent({
      systemPrompt: "you are a test agent",
      messages: [{ role: "user", content: "Summary for game nope?" }],
      client,
    });
    const trace = result.toolCalls[0]!;
    expect(trace.result.ok).toBe(false);
    if (trace.result.ok) throw new Error("unreachable");
    expect(trace.result.error.code).toBe("GAME_NOT_FOUND");
  });

  it("handles unknown tool names gracefully via the executeTool envelope", async () => {
    const client = makeMockClient([
      toolUseMessage("not_a_real_tool", {}, "toolu_bad"),
      textMessage("Sorry, I tried a tool that doesn't exist."),
    ]);
    const result = await runAgent({
      systemPrompt: "you are a test agent",
      messages: [{ role: "user", content: "test" }],
      client,
    });
    const trace = result.toolCalls[0]!;
    expect(trace.result.ok).toBe(false);
    if (trace.result.ok) throw new Error("unreachable");
    expect(trace.result.error.code).toBe("UNKNOWN_TOOL");
  });

  it("throws AgentLoopError when maxIterations is exceeded", async () => {
    const looping = toolUseMessage("list_games", {}, "toolu_loop");
    const client = makeMockClient([looping, looping, looping, looping]);
    await expect(
      runAgent({
        systemPrompt: "you are a test agent",
        messages: [{ role: "user", content: "loop forever" }],
        client,
        maxIterations: 3,
      })
    ).rejects.toBeInstanceOf(AgentLoopError);
  });
});

// ----------------------------------------------------------------------
// runAgentStream
// ----------------------------------------------------------------------

describe("runAgentStream", () => {
  it("yields text_delta events as the model produces text, then done", async () => {
    const client = makeStreamingClient([
      {
        textDeltas: ["Hello ", "from ", "the agent."],
        finalMessage: textMessage("Hello from the agent."),
      },
    ]);
    const events = await collect(
      runAgentStream({
        systemPrompt: "test",
        messages: [{ role: "user", content: "hi" }],
        client,
      })
    );
    const deltas = events.filter((e) => e.type === "text_delta");
    expect(deltas).toHaveLength(3);
    expect(events.find((e) => e.type === "done")).toBeDefined();
  });

  it("yields tool_use and tool_result events around a tool call, and reports correct iteration count", async () => {
    const client = makeStreamingClient([
      { textDeltas: [], finalMessage: toolUseMessage("list_games", {}, "toolu_s") },
      { textDeltas: ["Got it."], finalMessage: textMessage("Got it.") },
    ]);
    const events = await collect(
      runAgentStream({
        systemPrompt: "test",
        messages: [{ role: "user", content: "list games" }],
        client,
      })
    );
    expect(events.find((e) => e.type === "tool_use" && e.name === "list_games")).toBeDefined();
    expect(events.find((e) => e.type === "tool_result")).toBeDefined();
    const done = events.find((e) => e.type === "done");
    expect(done).toBeDefined();
    if (done && done.type === "done") {
      // Two model turns happened (tool_use → text), so iterations must be 2 — not "tool calls counted".
      expect(done.result.iterations).toBe(2);
    }
  });

  it("emits MAX_ITERATIONS_EXCEEDED error if the model never terminates", async () => {
    const looping: StreamConfig = {
      textDeltas: [],
      finalMessage: toolUseMessage("list_games", {}, "toolu_loop"),
    };
    const client = makeStreamingClient([looping, looping, looping]);
    const events = await collect(
      runAgentStream({
        systemPrompt: "test",
        messages: [{ role: "user", content: "loop" }],
        client,
        maxIterations: 2,
      })
    );
    const errEvent = events.find((e) => e.type === "error");
    expect(errEvent).toBeDefined();
    if (errEvent && errEvent.type === "error") {
      expect(errEvent.error.code).toBe("MAX_ITERATIONS_EXCEEDED");
    }
  });
});
