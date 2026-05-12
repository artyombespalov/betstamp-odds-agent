/**
 * Single source of truth for Anthropic 429 retry handling.
 *
 * Used by both the runtime agent loop and the eval harness so retry
 * behavior cannot silently diverge between the two — and in particular
 * so a single 429 can't trigger compounding retries (eval-wraps-agent).
 */

import Anthropic from "@anthropic-ai/sdk";
import { log } from "../log";

export interface RetryOptions {
  /** Max total attempts including the initial call. */
  maxAttempts: number;
  /** Hard cap on any single retry-after wait, in ms. */
  maxWaitMs?: number;
  /** Optional label for log lines, e.g. "agent_loop" or "evals". */
  label?: string;
}

const DEFAULT_MAX_WAIT = 60_000;

export async function withRateLimitRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions
): Promise<T> {
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT;

  for (let attempt = 0; attempt < options.maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const isRateLimit = e instanceof Anthropic.APIError && e.status === 429;
      if (!isRateLimit || attempt === options.maxAttempts - 1) throw e;

      const headers = (e as { headers?: Record<string, string> }).headers ?? {};
      const headerSeconds = Number.parseInt(headers["retry-after"] ?? "", 10);
      const waitMs = Number.isFinite(headerSeconds)
        ? Math.min(headerSeconds * 1000, maxWaitMs)
        : Math.min(2 ** attempt * 1000 + Math.random() * 500, maxWaitMs);

      log.warn("anthropic_rate_limited", {
        label: options.label ?? "unknown",
        attempt: attempt + 1,
        max_attempts: options.maxAttempts,
        wait_ms: waitMs,
      });
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  // Unreachable — the loop either returns or throws on the last attempt.
  throw new Error("withRateLimitRetry: exhausted attempts without throwing");
}
