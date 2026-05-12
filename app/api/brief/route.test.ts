import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: { ANTHROPIC_API_KEY: "test-key" },
}));

vi.mock("@/lib/agent/briefing", () => ({
  runBriefingStream: vi.fn().mockImplementation(async function* () {
    yield { type: "iteration", n: 1 };
    yield {
      type: "briefing",
      payload: {
        overview: "stub",
        anomalies: [],
        top_values: [],
        sportsbook_rankings: [],
        caveats: [],
      },
      toolCalls: [],
      iterations: 1,
    };
  }),
}));

import { POST } from "./route";

describe("POST /api/brief", () => {
  it("returns a streaming NDJSON response with briefing events", async () => {
    const response = await POST();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/x-ndjson");
    const text = await response.text();
    const lines = text.split("\n").filter((l) => l.length > 0);
    expect(lines.length).toBeGreaterThan(0);
    const briefingEvent = lines
      .map((l) => JSON.parse(l))
      .find((e: { type: string }) => e.type === "briefing");
    expect(briefingEvent).toBeDefined();
  });
});
