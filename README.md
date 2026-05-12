# Betstamp Odds Agent

> **Live demo:** [betstamp-odds-agent.vercel.app](https://betstamp-odds-agent.vercel.app)
> **Decision log:** [DEVLOG.md](./DEVLOG.md) — phase-by-phase record (weighted at 20% per the brief)

An AI analyst for NBA odds across 8 sportsbooks. Reads a static slate
of 80 records (10 games × 8 books), detects anomalies, surfaces value,
and produces a structured daily briefing the analyst can act on before
tip-off. Built as a Next.js 16 chat-first interface around a single
~30-line agent loop talking directly to the Anthropic SDK.

---

## Quickstart

```bash
# 1. Install
npm install

# 2. Configure
cp .env.local.example .env.local
# then add your ANTHROPIC_API_KEY

# 3. Run the app
npm run dev
# → http://localhost:3000

# 4. Or run the eval harness
npm run eval
# → evals/results/<timestamp>/{report.md, report.json}
```

The dataset ships in `data/odds.json` — no external API needed.

---

## What it does

Three jobs, in the chat:

| Mode | Trigger | Output |
|---|---|---|
| **Brief** | "Generate today's briefing" button or chip | Structured briefing (overview / anomalies / top values / sportsbook ranking / caveats) with per-flag confidence scores |
| **Chat** | Any follow-up question | Grounded answer, with tool calls visible inline; refuses out-of-scope honestly |
| **Detect/Analyze** | Implicit in both modes | 8 read tools: list_games, get_market_summary, find_stale_lines, find_outlier_prices, find_outlier_lines, find_arbitrage, rank_sportsbooks_by_vig, get_odds_for_game |

The agent reasons step-by-step in the chat, calls tools as it goes,
and each call surfaces as an inline pill (pending → ok / error,
expandable to show full input + result JSON). The structured briefing
is the output of a `submit_briefing` tool whose Zod schema IS the
contract — Anthropic enforces the shape, then we Zod-validate again
on extraction.

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│  Browser (app/)                                         │
│    • chat-first UI, inline tool pills, confidence pills │
│    • NDJSON stream client                               │
└──────────┬──────────────────────────────────────────────┘
           │ POST /api/{brief,chat}  (NDJSON over ReadableStream)
┌──────────▼──────────────────────────────────────────────┐
│  Next.js route handlers (app/api/)                      │
│    • zod-validated body, size guard, sanitized errors   │
│    • forward agent events as newline-delimited JSON     │
└──────────┬──────────────────────────────────────────────┘
           │
┌──────────▼──────────────────────────────────────────────┐
│  Agent loop (lib/agent/loop.ts)                         │
│    • while (stop_reason === "tool_use"), max 8/16 turns │
│    • 429-aware retry, max-tokens-truncated diagnostic   │
│    • streaming + non-streaming entry points             │
└──────────┬──────────────────────────────────────────────┘
           │
┌──────────▼──────────────────────────────────────────────┐
│  Tools (lib/tools/) — Zod schemas → JSON Schema         │
│    • single source of truth for runtime + LLM contract  │
│    • scoped executors: chat-mode cannot submit_briefing │
│    • { ok, data | error } envelope with hints           │
└──────────┬──────────────────────────────────────────────┘
           │
┌──────────▼──────────────────────────────────────────────┐
│  Deterministic core (lib/)                              │
│    • odds-math: implied prob, vig, no-vig, arb stake    │
│    • detectors: stale lines, outlier prices/lines, arb  │
│    • aggregates: per-market summary, book ranking       │
│    • 100% testable without the LLM                      │
└─────────────────────────────────────────────────────────┘
```

---

## Eval harness

```bash
npm run eval                            # full suite, default Haiku 4.5
npm run eval -- --filter betmgm         # single case (debug iteration)
npm run eval -- --model claude-sonnet-4-6   # release-quality run
```

**14 cases across 8 categories** (anomaly_detection × 3, refusal × 4,
math × 2, arbitrage / best_price / vig / fabrication / grounding × 1).

**Two scoring layers:**
- Deterministic — tool-call presence, substring + fabrication checks
- LLM-as-judge — 3-sample median, strict directional rubrics,
  threshold 0.6 (lowered because LLM judges skew lenient)

Live result on Haiku 4.5, judged by Sonnet 4.6:
**14 / 14 passed · $0.0584 · 47s wall**.

Each run writes `evals/results/<run_id>/{report.md, report.json}` with
per-case engineering metadata (tokens, USD, latency, iteration count).

---

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server (Turbopack) on http://localhost:3000 |
| `npm run build` | Production build |
| `npm run start` | Run the production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest, 123 cases |
| `npm run test:coverage` | Vitest + V8 coverage report |
| `npm run eval` | Run the eval harness |

---

## Tech choices in one sentence each

- **Next.js 16 + App Router** — native streaming via ReadableStream, one-command Vercel deploy.
- **Anthropic SDK direct, no LangChain or Vercel AI SDK** — single agent, ~6 tools; a framework would obscure the loop, which is the part worth showing.
- **Zod v4 + native `z.toJSONSchema`** — single source of truth for runtime validation AND the JSON Schema sent to Anthropic; zero drift by construction.
- **Vitest** — TS-native, fast, with V8 coverage; 123 tests across math, detectors, tools, agent loop, briefing extraction, eval scoring, suggestion logic.
- **No database** — 80 records fit in RAM; complexity budget belongs in the eval harness, not in infrastructure.
- **NDJSON wire format** — one JSON object per line; any HTTP client can consume line-by-line without an SSE framing library.

---

## Project layout

```
app/                          Next.js App Router
  api/{brief,chat}/route.ts   Streaming NDJSON endpoints
  components/                 ToolCallPill, BriefingCard, ChatThread, ...
  lib/conversation.ts         Turn/Segment state model + reducer
  lib/suggestions.ts          Heuristic, history-aware follow-up chips
  page.tsx                    Chat-first orchestrator
  globals.css                 Light + dark themes via CSS vars

lib/
  odds-math.ts                Pure math primitives
  detectors.ts                Stale, outlier price, outlier line, arb
  aggregate.ts                Game listing, market summary, book ranking
  dataset.ts                  Loader + flatten helper
  agent/
    loop.ts                   Tool-use loop + streaming variant
    briefing.ts               runBriefing / runBriefingStream
    briefing-schema.ts        Zod schema for the structured payload
    system-prompt.ts          CORE_RULES + chat/briefing prompts
    retry.ts                  429-aware retry helper
  tools/
    index.ts                  Registry, executor, JSON Schema export
    {7 read tools}.ts         One file per tool
    submit-briefing.ts        Structured-output capture tool
  api/stream.ts               NDJSON streamer, size guard, sanitizer
  api/stream-client.ts        Browser-side NDJSON reader
  log.ts                      Structured logger (JSON lines on stderr)

evals/
  ground_truth.json           14 cases, 8 categories
  types.ts                    Case / RunReport shapes + cost rate card
  scoring.ts                  Deterministic checks + 3-sample judge
  runner.ts                   Per-case runner + report aggregator
  report.ts                   Markdown + JSON writers
  run.ts                      CLI entrypoint

data/odds.json                Static 80-record NBA dataset
```

---

## Notes for reviewers

- Read [DEVLOG.md](./DEVLOG.md) for the phase-by-phase decision record.
  Every phase ends with explicit verification numbers (test counts,
  coverage, eval results).
- The agent's reasoning is visible end-to-end in the UI — every tool
  call shows up as an inline pill you can expand for full input/output.
  This is the "show your work" surface the brief asks for.
- Confidence scores on briefing flags are not lookup-table outputs.
  The system prompt asks the model to reason from evidence and penalize
  flags that depend on other flagged signals. The live result: the 8.1%
  DEN/MIL arb is downgraded to ~35% confidence because the agent
  recognizes it as feed-error-dependent.
- The eval harness is the artifact that puts a number on agent quality.
  14/14 passes on Haiku is the headline, but the per-case judge medians,
  cost, and latency are also tracked.
