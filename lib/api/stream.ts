/**
 * Helpers for serving an async event generator as a streaming HTTP response.
 *
 * Wire format: newline-delimited JSON (one event per line). NDJSON is the
 * least-magical streaming format — any HTTP client can parse it line-by-line,
 * no SSE-specific framing, no client SDK needed.
 */

const TEXT_ENCODER = new TextEncoder();

export interface StreamResponseOptions {
  /** Generator producing events to stream. Each event is JSON.stringify-able. */
  events: AsyncIterable<unknown>;
  /** Called if the underlying generator throws. Override to map to a custom error event. */
  onError?: (e: unknown) => unknown;
  /** Optional response status. Defaults to 200. */
  status?: number;
}

export function ndjsonStreamResponse(options: StreamResponseOptions): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of options.events) {
          controller.enqueue(TEXT_ENCODER.encode(JSON.stringify(event) + "\n"));
        }
      } catch (e) {
        const errEvent = options.onError
          ? options.onError(e)
          : { type: "error", error: { code: "STREAM_ERROR", message: errorMessage(e) } };
        controller.enqueue(TEXT_ENCODER.encode(JSON.stringify(errEvent) + "\n"));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: options.status ?? 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

export function errorResponse(code: string, message: string, status = 400): Response {
  return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Reject requests whose Content-Length header exceeds `maxBytes` before
 * we touch the body. Returns `null` if the request passes; an error
 * Response otherwise.
 *
 * `request.json()` in App Router buffers the entire body into memory before
 * parsing; without an upstream guard, a hostile client can force a large
 * allocation by setting Content-Length truthfully and pushing junk bytes.
 */
export function enforceMaxBodySize(request: Request, maxBytes: number): Response | null {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const size = Number.parseInt(declared, 10);
    if (Number.isFinite(size) && size > maxBytes) {
      return errorResponse(
        "PAYLOAD_TOO_LARGE",
        `Request body exceeds ${maxBytes} bytes.`,
        413
      );
    }
  }
  return null;
}

/**
 * Sanitize an error message before forwarding it to the client. Strips
 * anything that looks like a key/secret or stack frame; falls back to a
 * generic message if nothing safe remains.
 *
 * Always log the original full error server-side BEFORE calling this.
 */
export function sanitizeErrorMessage(e: unknown, fallback = "An internal error occurred."): string {
  const raw = e instanceof Error ? e.message : String(e);
  // Strip likely secrets / tokens / paths
  const cleaned = raw
    .replace(/sk-[\w-]{10,}/g, "[redacted]")
    .replace(/Bearer\s+[\w.-]+/gi, "Bearer [redacted]")
    .replace(/\bat\s+\S+:\d+:\d+/g, "")
    .trim();
  return cleaned.length > 0 && cleaned.length < 300 ? cleaned : fallback;
}
