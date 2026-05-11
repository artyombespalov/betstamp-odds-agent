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
