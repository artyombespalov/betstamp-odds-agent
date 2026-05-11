# Development Log

My decisions per phase. Short by design — the code is the proof; this captures
the *why*.

---

## Phase 1 — Scaffold

**Decisions:**
- **Anthropic SDK direct, no LangChain or Vercel AI SDK.** Single agent,
  ~6 tools — a framework would obscure the loop, which is the part worth
  showing.
- **Zod as the single source of truth for tool I/O.** Same schema validates
  runtime input and emits the JSON Schema Anthropic's `tools` parameter
  consumes. Zero drift possible.
- **No DB.** 80 records fit in memory; complexity budget belongs in the
  eval harness (Phase 8), not in infrastructure.
- **80% coverage gate now, 95% on math/detectors when they land.** I want
  the deterministic core proven before the LLM ever touches it.

**Workflow:**
- Drove the build from Claude Code (Opus 4.7, 1M context). Locked the
  10-phase plan via the `/plan` subagent before writing any code.
- Configured a project-scoped memory hook so the assistant pauses after
  every phase for me to review code, tests, and decisions.

**Stack:** Next.js 16 · React 19 · Anthropic SDK · Zod v4 · Vitest · Tailwind v4.

---

## Phase 2 — Deterministic Core

**Decisions:**
- **TDD-first for the math and detectors.** Hand-computed test cases drive
  the implementation. If the agent ever produces a wrong probability or
  misses a seeded anomaly, the test goes red before the demo does.
- **Median + MAD, not mean + stddev.** A single rogue line should never
  drag the baseline enough to mask itself. MAD with the 0.6745 scaling
  gives me a roughly normal-comparable z-score.
- **Arbitrage detector excludes stale lines (configurable).** A 12-hour-old
  price will trip the cross-book best-of-each-side check almost every
  game — that's a false positive, not an opportunity. The detector accepts
  an `excludeStaleMinutes` option that filters stale records first.
- **Canonical side ordering** (home/away, over/under) so output is
  deterministic regardless of input order — the LLM should never see
  flapping book-A/book-B assignments between runs.
- **Pair vig per sportsbook**, not by array index. Same book on both sides
  of the same market — the alternative (zipping by position) is the kind
  of subtle correctness bug a hiring reviewer will catch.

**Workflow:**
- Ran the `code-reviewer` subagent against the entire core before committing.
  It caught two HIGH-severity bugs I'd written (index-based vig pairing;
  Map-insertion-order side naming in arb detector) plus several mid-tier
  refinements. All fixed before this commit.
- 48 tests, 95% statement / 98% line coverage. Math and detectors hit
  the 95% target I set in Phase 1.

**Shipped:** `lib/odds-math.ts`, `lib/detectors.ts`, `lib/aggregate.ts`,
`lib/dataset.ts`, `lib/util.ts`, full test suites against synthetic
fixtures *and* the real seeded anomalies (PointsBet/Caesars/BetRivers
stale; BetMGM Bucks/Nuggets ML outlier).

**Verification:** `tsc --noEmit` clean, `vitest run --coverage` 48/48 green.
