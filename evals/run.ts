#!/usr/bin/env tsx
/**
 * Eval CLI — `npm run eval` (or `npx tsx evals/run.ts`).
 *
 * Reads ground_truth.json, runs each case against the agent loop,
 * scores deterministically + via LLM-as-judge, writes a
 * timestamped report to evals/results/<run_id>/.
 *
 * Flags:
 *   --filter <substring>   only run cases whose id includes this substring
 *   --model <name>         override agent model (default env.EVAL_MODEL)
 *   --judge <name>         override judge model (default env.JUDGE_MODEL)
 *   --concurrency <n>      run N cases in parallel (default 3)
 */

import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Load .env.local FIRST. The lib/env module uses lazy getters, so as long
// as we populate process.env before any getter fires, static imports are fine.
loadDotenvLocal();

import { env } from "../lib/env";
import { writeReport } from "./report";
import { buildReport, makeAnthropicClient, runCase } from "./runner";
import type { GroundTruth } from "./types";

function loadDotenvLocal() {
  const path = join(process.cwd(), ".env.local");
  if (!existsSync(path)) return;
  const content = readFileSync(path, "utf-8");
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

interface CliArgs {
  filter?: string;
  model?: string;
  judge?: string;
  concurrency: number;
}

function parseArgs(argv: string[]): CliArgs {
  // Default sequential — running concurrent against Haiku hits the 50K
  // tokens/min rate limit on the first parallel batch given our system
  // prompt + tool schema size. Override with --concurrency N if your
  // org has a higher TPM.
  const args: CliArgs = { concurrency: 1 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--filter") args.filter = argv[++i];
    else if (a === "--model") args.model = argv[++i];
    else if (a === "--judge") args.judge = argv[++i];
    else if (a === "--concurrency") args.concurrency = Number.parseInt(argv[++i] ?? "3", 10);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const agentModel = args.model ?? env.EVAL_MODEL;
  const judgeModel = args.judge ?? env.JUDGE_MODEL;

  const gtRaw = await readFile(join(process.cwd(), "evals", "ground_truth.json"), "utf-8");
  const gt = JSON.parse(gtRaw) as GroundTruth;

  let cases = gt.cases;
  if (args.filter) {
    cases = cases.filter((c) => c.id.includes(args.filter!));
  }
  if (cases.length === 0) {
    console.error(`No cases match filter '${args.filter ?? ""}'.`);
    process.exit(1);
  }

  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const startedAt = new Date().toISOString();

  console.error(
    `\n[eval] running ${cases.length} case(s) against ${agentModel} (judge: ${judgeModel}) with concurrency=${args.concurrency}\n`
  );

  const client = makeAnthropicClient();
  const results = await runWithConcurrency(cases, args.concurrency, async (c) => {
    const start = Date.now();
    try {
      const result = await runCase({ case: c, agentModel, judgeModel, client });
      const ms = Date.now() - start;
      console.error(
        `  ${result.passed ? "✓" : "✗"} ${c.id.padEnd(40)} ${ms.toString().padStart(5)}ms  $${result.meta.usd.toFixed(4)}`
      );
      return result;
    } catch (e) {
      console.error(`  ✗ ${c.id.padEnd(40)}  ERROR: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    }
  });

  const finishedAt = new Date().toISOString();
  const report = buildReport({
    runId,
    startedAt,
    finishedAt,
    agentModel,
    judgeModel,
    cases: results,
  });
  const { dir } = await writeReport(report);

  // Stdout summary
  const passRate = ((report.passed / report.total) * 100).toFixed(1);
  console.error(
    `\n[eval] ${report.passed} / ${report.total} passed (${passRate}%)  ·  $${report.totals.usd.toFixed(4)}  ·  ${(report.totals.latency_ms / 1000).toFixed(1)}s wall`
  );
  console.error(`[eval] report → ${dir}/report.md\n`);

  if (report.failed > 0) process.exit(1);
}

/** Bounded-concurrency map: never more than `n` promises in flight. */
async function runWithConcurrency<T, U>(
  items: T[],
  n: number,
  fn: (item: T) => Promise<U>
): Promise<U[]> {
  const results: U[] = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await fn(items[i]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return results;
}

main().catch((e) => {
  console.error("[eval] fatal:", e);
  process.exit(1);
});
