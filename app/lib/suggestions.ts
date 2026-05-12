/**
 * Pick context-aware follow-up suggestions for the analyst.
 *
 * Heuristic-based (not LLM-generated) — fast, predictable, free.
 * The set adapts to whatever the briefing actually contains:
 *   - if there are arbs, suggest drilling into them
 *   - if there's a flagged book, suggest asking why
 *   - always include a value-shopping prompt
 */

import type { BriefingPayloadType } from "@/lib/agent/briefing-schema";

const FALLBACK = [
  "Show me the arbitrage details",
  "Which sportsbook should I avoid?",
  "What's the best value tonight?",
];

export function suggestionsFromBriefing(
  briefing: BriefingPayloadType | null
): string[] {
  if (!briefing) return FALLBACK;

  const out: string[] = [];

  // 1. Most-severe anomaly → pivot to "why was X flagged?"
  const high = briefing.anomalies.find((a) => a.severity === "high");
  if (high?.affected_sportsbook) {
    out.push(`Why did you flag ${high.affected_sportsbook}?`);
  } else if (high) {
    out.push("Why is the top anomaly flagged as high severity?");
  }

  // 2. Arb-specific drill-down if any anomaly is an arb
  if (briefing.anomalies.some((a) => a.kind === "arbitrage")) {
    out.push("Show me the full arbitrage math");
  }

  // 3. Books-to-avoid is a perennial analyst question
  out.push("Which sportsbook should I avoid tonight?");

  // 4. Best-value prompt grounded in the top value if available
  const topValue = briefing.top_values[0];
  if (topValue) {
    out.push(`Best price on ${teamFromHeadline(topValue.headline) ?? "tonight's top value"}?`);
  }

  return Array.from(new Set(out)).slice(0, 4);
}

/**
 * Best-effort: pull the team-side mentioned in the headline so the
 * suggestion reads naturally. Falls back to null.
 */
function teamFromHeadline(headline: string): string | null {
  const match = headline.match(/^([A-Z]{2,4}|[A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/);
  return match ? match[1] : null;
}

export const CHAT_FALLBACK_SUGGESTIONS = [
  "Compare two sportsbooks",
  "Show me the no-vig fair price",
  "Find another value play",
];
