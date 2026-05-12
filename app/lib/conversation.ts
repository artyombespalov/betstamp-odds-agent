/**
 * Client-side conversation model.
 *
 * The chat is a list of `Turn`s. User turns are simple strings. Assistant
 * turns are an ordered list of `Segment`s — text, tool calls, and the final
 * structured briefing — that get appended in real time as NDJSON events
 * arrive from /api/brief or /api/chat.
 *
 * Why this shape: the renderer can walk a single ordered list and place
 * inline tool pills exactly where they happened in the stream, instead of
 * guessing layout from a flat events log.
 */

import type { BriefingPayloadType } from "@/lib/agent/briefing-schema";

export interface UserTurn {
  id: string;
  role: "user";
  content: string;
}

export interface AssistantTurn {
  id: string;
  role: "assistant";
  segments: Segment[];
  status: "streaming" | "done" | "error";
  /** If `error`, the reason is here. */
  errorMessage?: string;
}

export type Turn = UserTurn | AssistantTurn;

export type Segment = TextSegment | ToolCallSegment | BriefingSegment;

export interface TextSegment {
  kind: "text";
  text: string;
}

export interface ToolCallSegment {
  kind: "tool_call";
  id: string;
  name: string;
  input: unknown;
  /** Set once the tool result lands. */
  result?: unknown;
  status: "pending" | "ok" | "error";
}

export interface BriefingSegment {
  kind: "briefing";
  payload: BriefingPayloadType;
}

// ----------------------------------------------------------------------
// Discriminated union of every NDJSON event the routes can yield.
// ----------------------------------------------------------------------

export type StreamEvent =
  | { type: "iteration"; n: number }
  | { type: "text_delta"; delta: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | {
      type: "tool_result";
      id: string;
      result: { ok?: boolean; data?: unknown; error?: { code?: string; message?: string }; hint?: string };
    }
  | { type: "done"; result: unknown }
  | { type: "briefing"; payload: BriefingPayloadType; toolCalls: unknown; iterations: number }
  | { type: "error"; error: { code: string; message: string } };

// ----------------------------------------------------------------------
// Reducers — append a stream event into the in-flight assistant turn.
// All reducers return a NEW assistant turn (immutable update).
// ----------------------------------------------------------------------

export function applyEventToTurn(turn: AssistantTurn, event: StreamEvent): AssistantTurn {
  switch (event.type) {
    case "text_delta":
      return appendText(turn, event.delta);
    case "tool_use":
      return appendSegment(turn, {
        kind: "tool_call",
        id: event.id,
        name: event.name,
        input: event.input,
        status: "pending",
      });
    case "tool_result":
      return resolveToolCall(turn, event.id, event.result);
    case "briefing":
      return appendSegment(turn, { kind: "briefing", payload: event.payload });
    case "error":
      return { ...turn, status: "error", errorMessage: event.error.message };
    case "done":
      return { ...turn, status: "done" };
    case "iteration":
      return turn;
  }
}

function appendText(turn: AssistantTurn, delta: string): AssistantTurn {
  const last = turn.segments[turn.segments.length - 1];
  if (last && last.kind === "text") {
    return {
      ...turn,
      segments: [
        ...turn.segments.slice(0, -1),
        { kind: "text", text: last.text + delta },
      ],
    };
  }
  return appendSegment(turn, { kind: "text", text: delta });
}

function appendSegment(turn: AssistantTurn, segment: Segment): AssistantTurn {
  return { ...turn, segments: [...turn.segments, segment] };
}

function resolveToolCall(
  turn: AssistantTurn,
  id: string,
  result: { ok?: boolean; data?: unknown; error?: { code?: string; message?: string }; hint?: string }
): AssistantTurn {
  // Trust nothing but explicit ok:true. Anything else (false, missing, malformed) → error.
  const status: ToolCallSegment["status"] = result?.ok === true ? "ok" : "error";
  return {
    ...turn,
    segments: turn.segments.map((s) =>
      s.kind === "tool_call" && s.id === id ? { ...s, result, status } : s
    ),
  };
}

// ----------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------

let counter = 0;
export function newId(prefix = "id"): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter}`;
}

export function newAssistantTurn(): AssistantTurn {
  return {
    id: newId("a"),
    role: "assistant",
    segments: [],
    status: "streaming",
  };
}

export function newUserTurn(content: string): UserTurn {
  return { id: newId("u"), role: "user", content };
}

/**
 * Compact text-only history for sending to /api/chat.
 *
 * Deliberate choice: assistant turns that consist ENTIRELY of tool calls
 * with no prose are dropped from the rewound history. Two reasons:
 *
 *   1. The Anthropic chat API allows assistant turns with tool_use blocks,
 *      but each such block needs the matching tool_result block in the
 *      next turn — reconstructing that pair from our client-side state
 *      would be brittle.
 *   2. The agent loop re-runs tools fresh each turn anyway. The model
 *      doesn't need historical tool results to answer the next question;
 *      it needs the *prose conclusions* drawn from those results, which
 *      ARE preserved here.
 *
 * Concrete consequence: in practice every assistant turn contains a text
 * segment (the model is prompted to narrate). Tool-only turns would only
 * happen if the prompt changed to suppress prose — at which point this
 * function's behavior is the right one to revisit.
 */
export function toApiMessages(
  turns: Turn[]
): { role: "user" | "assistant"; content: string }[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const t of turns) {
    if (t.role === "user") {
      out.push({ role: "user", content: t.content });
      continue;
    }
    const text = t.segments
      .filter((s): s is TextSegment => s.kind === "text")
      .map((s) => s.text)
      .join("\n")
      .trim();
    if (text.length > 0) out.push({ role: "assistant", content: text });
  }
  return out;
}
