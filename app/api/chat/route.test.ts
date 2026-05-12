import { describe, expect, it, vi } from "vitest";

// Stub the env module so the route doesn't fail on missing ANTHROPIC_API_KEY
vi.mock("@/lib/env", () => ({
  env: { ANTHROPIC_API_KEY: "test-key" },
}));

// Stub the agent loop so we don't make real API calls
vi.mock("@/lib/agent/loop", () => ({
  runAgentStream: vi.fn().mockImplementation(async function* () {
    yield { type: "iteration", n: 1 };
    yield { type: "text_delta", delta: "stubbed response" };
    yield {
      type: "done",
      result: { text: "stubbed response", toolCalls: [], iterations: 1, finalMessage: {}, stopReason: "end_turn" },
    };
  }),
}));

import { POST } from "./route";

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/chat", () => {
  it("returns INVALID_JSON for non-JSON bodies", async () => {
    const response = await POST(
      new Request("http://localhost/api/chat", { method: "POST", body: "not-json" })
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe("INVALID_JSON");
  });

  it("returns INVALID_REQUEST when messages array is missing", async () => {
    const response = await POST(jsonRequest({}));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe("INVALID_REQUEST");
  });

  it("returns INVALID_REQUEST when messages contains an unknown role", async () => {
    const response = await POST(
      jsonRequest({ messages: [{ role: "system", content: "hi" }] })
    );
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe("INVALID_REQUEST");
  });

  it("returns a streaming NDJSON response for a valid request", async () => {
    const response = await POST(
      jsonRequest({ messages: [{ role: "user", content: "What's up?" }] })
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/x-ndjson");
    const text = await response.text();
    const lines = text.split("\n").filter((l) => l.length > 0);
    expect(lines.length).toBeGreaterThan(0);
    const first = JSON.parse(lines[0]!);
    expect(first.type).toBeDefined();
  });

  it("returns 413 when content-length exceeds the cap", async () => {
    const response = await POST(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", "content-length": String(2 * 1024 * 1024) },
        body: JSON.stringify({ messages: [{ role: "user", content: "x" }] }),
      })
    );
    expect(response.status).toBe(413);
    const body = await response.json();
    expect(body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });
});
