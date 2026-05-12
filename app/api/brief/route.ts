/**
 * POST /api/brief — generate today's market briefing.
 *
 * Streams BriefingEvent objects (text deltas, tool_use, tool_result,
 * iteration, briefing, error) as newline-delimited JSON. The client
 * consumes them in real time so the analyst sees the agent reasoning,
 * then renders the structured briefing once it lands.
 */

import { runBriefingStream } from "@/lib/agent/briefing";
import { errorResponse, ndjsonStreamResponse, sanitizeErrorMessage } from "@/lib/api/stream";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Single-user demo: no rate limiting. In production, gate by user/IP and
// enforce a per-minute cap — briefing runs are expensive (multiple LLM turns).
export async function POST(): Promise<Response> {
  try {
    void env.ANTHROPIC_API_KEY;
  } catch (e) {
    return errorResponse(
      "MISSING_API_KEY",
      sanitizeErrorMessage(e, "Server is not configured to call the LLM."),
      500
    );
  }

  return ndjsonStreamResponse({
    events: runBriefingStream(),
    onError: (e) => {
      console.error("[/api/brief] stream failed:", e);
      return {
        type: "error",
        error: {
          code: "BRIEFING_FAILED",
          message: sanitizeErrorMessage(e, "The briefing agent failed to respond."),
        },
      };
    },
  });
}
