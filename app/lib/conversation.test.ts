import { describe, expect, it } from "vitest";
import {
  applyEventToTurn,
  newAssistantTurn,
  newUserTurn,
  toApiMessages,
  type AssistantTurn,
  type Turn,
} from "./conversation";

describe("applyEventToTurn", () => {
  it("appends text deltas into a single text segment", () => {
    let turn = newAssistantTurn();
    turn = applyEventToTurn(turn, { type: "text_delta", delta: "Hello " });
    turn = applyEventToTurn(turn, { type: "text_delta", delta: "world." });
    const last = turn.segments[turn.segments.length - 1];
    expect(last?.kind).toBe("text");
    if (last?.kind === "text") expect(last.text).toBe("Hello world.");
  });

  it("creates a tool_call segment in pending state on tool_use", () => {
    let turn = newAssistantTurn();
    turn = applyEventToTurn(turn, {
      type: "tool_use",
      id: "toolu_1",
      name: "list_games",
      input: {},
    });
    const seg = turn.segments[0];
    expect(seg?.kind).toBe("tool_call");
    if (seg?.kind === "tool_call") {
      expect(seg.name).toBe("list_games");
      expect(seg.status).toBe("pending");
    }
  });

  it("resolves a tool_call to ok only on explicit ok:true", () => {
    let turn = newAssistantTurn();
    turn = applyEventToTurn(turn, { type: "tool_use", id: "x", name: "list_games", input: {} });
    turn = applyEventToTurn(turn, { type: "tool_result", id: "x", result: { ok: true, data: [] } });
    const seg = turn.segments[0];
    if (seg?.kind === "tool_call") expect(seg.status).toBe("ok");
  });

  it("resolves to error on ok:false OR missing ok (defensive)", () => {
    let turn1 = newAssistantTurn();
    turn1 = applyEventToTurn(turn1, { type: "tool_use", id: "y", name: "x", input: {} });
    turn1 = applyEventToTurn(turn1, {
      type: "tool_result",
      id: "y",
      result: { ok: false, error: { code: "X" } },
    });
    expect((turn1.segments[0] as { status: string }).status).toBe("error");

    let turn2 = newAssistantTurn();
    turn2 = applyEventToTurn(turn2, { type: "tool_use", id: "z", name: "x", input: {} });
    turn2 = applyEventToTurn(turn2, {
      type: "tool_result",
      id: "z",
      result: { data: "weird" } as unknown as { ok: boolean },
    });
    expect((turn2.segments[0] as { status: string }).status).toBe("error");
  });
});

describe("toApiMessages — tool-only assistant turns are intentionally dropped", () => {
  it("keeps user turns and assistant turns with prose", () => {
    const turns: Turn[] = [
      newUserTurn("hi"),
      mockAssistantTurn(["text"], "Hello there."),
      newUserTurn("ok"),
    ];
    expect(toApiMessages(turns)).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "Hello there." },
      { role: "user", content: "ok" },
    ]);
  });

  it("drops assistant turns that contain ONLY tool calls (no text)", () => {
    // Documented deliberate behavior; see toApiMessages JSDoc.
    const turns: Turn[] = [
      newUserTurn("show me arbs"),
      mockAssistantTurn(["tool_call"]),
      newUserTurn("ok"),
    ];
    expect(toApiMessages(turns)).toEqual([
      { role: "user", content: "show me arbs" },
      { role: "user", content: "ok" },
    ]);
  });

  it("keeps the prose part of mixed turns (prose + tool_call)", () => {
    const turns: Turn[] = [
      newUserTurn("show me"),
      mockAssistantTurn(["text", "tool_call", "text"], "Result: 3 arbs found."),
    ];
    expect(toApiMessages(turns)).toEqual([
      { role: "user", content: "show me" },
      { role: "assistant", content: "Result: 3 arbs found." },
    ]);
  });
});

// ----------------------------------------------------------------------
// Test helpers
// ----------------------------------------------------------------------

function mockAssistantTurn(
  segmentKinds: ("text" | "tool_call")[],
  text = "stub"
): AssistantTurn {
  const turn = newAssistantTurn();
  return {
    ...turn,
    status: "done",
    segments: segmentKinds.map((k, i) =>
      k === "text"
        ? { kind: "text" as const, text: i === 0 ? text : "" }
        : {
            kind: "tool_call" as const,
            id: `t_${i}`,
            name: "list_games",
            input: {},
            status: "ok" as const,
            result: { ok: true, data: [] },
          }
    ),
  };
}
