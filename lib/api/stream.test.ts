import { describe, expect, it } from "vitest";
import {
  enforceMaxBodySize,
  errorResponse,
  ndjsonStreamResponse,
  sanitizeErrorMessage,
} from "./stream";

async function readNdjson(response: Response): Promise<unknown[]> {
  expect(response.body).toBeDefined();
  const text = await response.text();
  return text
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line));
}

describe("ndjsonStreamResponse", () => {
  it("sets correct headers and serializes events as one JSON object per line", async () => {
    async function* events() {
      yield { type: "a", n: 1 };
      yield { type: "b", n: 2 };
      yield { type: "c", n: 3 };
    }
    const response = ndjsonStreamResponse({ events: events() });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/x-ndjson");
    expect(response.headers.get("Cache-Control")).toContain("no-cache");

    const events_out = await readNdjson(response);
    expect(events_out).toEqual([
      { type: "a", n: 1 },
      { type: "b", n: 2 },
      { type: "c", n: 3 },
    ]);
  });

  it("emits a final error event if the generator throws", async () => {
    async function* events() {
      yield { type: "ok", n: 1 };
      throw new Error("upstream blew up");
    }
    const response = ndjsonStreamResponse({ events: events() });
    const events_out = await readNdjson(response);
    expect(events_out[0]).toEqual({ type: "ok", n: 1 });
    expect(events_out[1]).toMatchObject({
      type: "error",
      error: { code: "STREAM_ERROR", message: expect.stringContaining("blew up") },
    });
  });

  it("uses the onError mapper if provided", async () => {
    async function* events(): AsyncGenerator<unknown, void, void> {
      throw new Error("boom");
    }
    const response = ndjsonStreamResponse({
      events: events(),
      onError: (e) => ({ type: "custom_error", reason: (e as Error).message }),
    });
    const events_out = await readNdjson(response);
    expect(events_out[0]).toEqual({ type: "custom_error", reason: "boom" });
  });
});

describe("errorResponse", () => {
  it("returns a JSON error envelope with the given status code", async () => {
    const response = errorResponse("BAD_INPUT", "missing field x", 422);
    expect(response.status).toBe(422);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    const body = await response.json();
    expect(body).toEqual({ ok: false, error: { code: "BAD_INPUT", message: "missing field x" } });
  });

  it("defaults to 400 if no status provided", () => {
    const response = errorResponse("X", "y");
    expect(response.status).toBe(400);
  });
});

describe("enforceMaxBodySize", () => {
  function reqWithLength(length: number | null): Request {
    const headers: Record<string, string> = {};
    if (length !== null) headers["content-length"] = String(length);
    return new Request("http://localhost", { method: "POST", headers, body: "x" });
  }

  it("returns null when content-length is under the cap", () => {
    expect(enforceMaxBodySize(reqWithLength(100), 1000)).toBeNull();
  });

  it("returns 413 when content-length exceeds the cap", async () => {
    const response = enforceMaxBodySize(reqWithLength(5_000_000), 1000);
    expect(response).not.toBeNull();
    expect(response!.status).toBe(413);
    const body = await response!.json();
    expect(body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("returns null when content-length header is missing", () => {
    expect(enforceMaxBodySize(reqWithLength(null), 1000)).toBeNull();
  });
});

describe("sanitizeErrorMessage", () => {
  it("redacts sk-* keys", () => {
    expect(sanitizeErrorMessage(new Error("Auth failed: sk-ant-1234567890abc"))).toContain("[redacted]");
  });

  it("redacts Bearer tokens", () => {
    expect(sanitizeErrorMessage(new Error("Bearer abc.def.ghi"))).toContain("[redacted]");
  });

  it("returns the fallback for empty / oversized errors", () => {
    expect(sanitizeErrorMessage(new Error(""), "fallback")).toBe("fallback");
    expect(sanitizeErrorMessage(new Error("x".repeat(400)), "fallback")).toBe("fallback");
  });

  it("preserves a short, clean message", () => {
    expect(sanitizeErrorMessage(new Error("Connection refused"))).toBe("Connection refused");
  });
});
