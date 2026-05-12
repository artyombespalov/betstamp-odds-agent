/**
 * Pick context-aware follow-up suggestions for the analyst.
 *
 * Heuristic-based (not LLM-generated) — fast, predictable, free.
 * The pool adapts to whatever the briefing actually contains, then the
 * caller filters out suggestions that overlap with user messages already
 * in the conversation. That way:
 *   - "Why did you flag BetMGM?" disappears once asked (or paraphrased)
 *   - "Show me the arbitrage math" disappears once anything arb-related is asked
 *   - Fresh chips bubble up from the pool as old ones get used
 *
 * Matching uses significant-word overlap (≥50%), not exact strings, so
 * "Are there any arbitrage opportunities?" correctly suppresses "Show me
 * the arbitrage details" without needing identical phrasing.
 */

import type { BriefingPayloadType } from "@/lib/agent/briefing-schema";

/** Special chip id — triggers the briefing flow, not a chat message. */
export const GENERATE_BRIEFING_CHIP = "Generate today's briefing";

const FALLBACK = [
  "Show me the arbitrage details",
  "Which sportsbook should I avoid tonight?",
  "What's the best value tonight?",
  "Explain no-vig fair price",
  "Compare two sportsbooks on vig",
  "What's the cleanest reference book tonight?",
  "Find an off-market spread or total",
];

/**
 * Build the FULL pool of contextual suggestions from a briefing.
 * Caller decides how many to show + filters by what's already been asked.
 */
export function suggestionsFromBriefing(briefing: BriefingPayloadType | null): string[] {
  if (!briefing) return FALLBACK;

  const out: string[] = [];

  // 1. Drill into the highest-severity anomalies (one chip per book named)
  const flaggedBooks = new Set<string>();
  for (const a of briefing.anomalies) {
    if (a.severity !== "high") continue;
    if (a.affected_sportsbook && !flaggedBooks.has(a.affected_sportsbook)) {
      flaggedBooks.add(a.affected_sportsbook);
      out.push(`Why did you flag ${a.affected_sportsbook}?`);
    }
  }

  // 2. Arbitrage drill-down
  if (briefing.anomalies.some((a) => a.kind === "arbitrage")) {
    out.push("Show me the full arbitrage math");
  }

  // 3. Books-to-avoid
  out.push("Which sportsbook should I avoid tonight?");

  // 4. Top-value follow-up
  const topValue = briefing.top_values[0];
  if (topValue) {
    const teamHint = teamFromHeadline(topValue.headline);
    out.push(`What's the best price on ${teamHint ?? "the headline value"}?`);
  }

  // 5. Compare extremes from the ranking
  if (briefing.sportsbook_rankings.length >= 2) {
    const a = briefing.sportsbook_rankings[0]!.sportsbook;
    const b = briefing.sportsbook_rankings[briefing.sportsbook_rankings.length - 1]!.sportsbook;
    out.push(`Compare ${a} and ${b} on vig`);
  }

  // 6. Methodology question
  out.push("Explain no-vig fair price");

  // 7. Generic fallbacks that always make sense
  out.push("What's the cleanest reference book tonight?");

  return Array.from(new Set(out));
}

/**
 * Significant-word overlap match.
 *
 * Returns true if `a` and `b` share a meaningful fraction of their
 * non-stopword tokens (default ≥50%). Used to dedupe a suggestion
 * against user messages even when the wording differs.
 *
 *   "Are there any arbitrage opportunities?" vs "Show me the arbitrage details"
 *   → tokens: { arbitrage, opportunities } vs { arbitrage, details }
 *   → overlap = 1 / max(2,2) = 0.5 → match (suppress)
 */
const STOPWORDS = new Set([
  "a", "an", "the", "is", "are", "of", "to", "in", "on", "for", "and", "or",
  "do", "does", "did", "i", "you", "me", "my", "your", "with", "any", "some",
  "show", "tell", "give", "find", "what", "whats", "which", "who", "how", "why",
  "tonight", "today", "us", "from", "by", "at", "be", "can", "should", "would",
  "explain", "this", "that", "those", "these", "want", "could", "will", "have",
  "has", "had", "about", "us",
]);

function tokenize(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 0 && !STOPWORDS.has(w))
  );
}

function jaccardLike(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / Math.max(a.size, b.size);
}

/**
 * Filter a suggestion pool against the user's existing messages.
 * A suggestion is "already asked" if its significant tokens overlap with
 * any earlier user turn by ≥ `threshold` (default 0.5). Returns up to
 * `take` suggestions.
 */
export function filterUnusedSuggestions(
  pool: string[],
  userMessages: string[],
  take = 4,
  threshold = 0.5
): string[] {
  const askedTokens = userMessages.map(tokenize);
  return pool
    .filter((s) => {
      // GENERATE_BRIEFING_CHIP is special — it triggers the briefing
      // flow, not a chat message, so it never matches a typed query.
      if (s === GENERATE_BRIEFING_CHIP) return true;
      const candTokens = tokenize(s);
      return !askedTokens.some((ut) => jaccardLike(candTokens, ut) >= threshold);
    })
    .slice(0, take);
}

function teamFromHeadline(headline: string): string | null {
  const match = headline.match(/^([A-Z]{2,4}|[A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/);
  return match ? match[1] : null;
}

export const CHAT_FALLBACK_SUGGESTIONS = FALLBACK;
