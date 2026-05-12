import { BriefingPayload, type BriefingPayloadType } from "../agent/briefing-schema";
import { ok, type ToolDefinition } from "./types";

/**
 * The structured-output tool. The LLM calls this exactly once at the end of
 * a briefing run with the full structured payload. The handler is a no-op
 * acknowledgement — `runBriefing` intercepts the call and returns the
 * (Zod-validated) payload to the caller. This gives us the rigor of
 * JSON-mode without its rendering / parsing fragility.
 */
export const submitBriefingTool: ToolDefinition<
  BriefingPayloadType,
  { accepted: true; message: string }
> = {
  name: "submit_briefing",
  description:
    "Submit the structured daily briefing. Call this EXACTLY ONCE at the end " +
    "of your briefing run, after you've gathered evidence with the read tools. " +
    "Every claim in the payload must be tied to a tool result you've already " +
    "called — do not invent numbers, sportsbooks, or anomalies here. " +
    "Once you receive a successful response, the briefing run is complete — " +
    "do NOT call this tool again or attempt to refine the payload.",
  inputSchema: BriefingPayload,
  handler: () =>
    ok({
      accepted: true,
      message:
        "Briefing accepted. The run is complete — do not call submit_briefing again.",
    }),
};
