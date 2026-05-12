/**
 * Human-readable + machine-readable report writers.
 *
 * Outputs to evals/results/<timestamp>/{report.json, report.md}.
 * The Markdown report is optimized for the hiring-team eyes — pass rate
 * summary up top, per-case detail below.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CaseResult, RunReport } from "./types";

export async function writeReport(report: RunReport): Promise<{ dir: string }> {
  const dir = join(process.cwd(), "evals", "results", report.run_id);
  await mkdir(dir, { recursive: true });

  await writeFile(join(dir, "report.json"), JSON.stringify(report, null, 2));
  await writeFile(join(dir, "report.md"), renderMarkdown(report));

  return { dir };
}

export function renderMarkdown(report: RunReport): string {
  const passRate = ((report.passed / report.total) * 100).toFixed(1);
  const avgLatency = Math.round(report.totals.latency_ms / report.total);

  const categoryLines = Object.entries(report.by_category)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([cat, s]) =>
        `| ${cat} | ${s.passed} / ${s.total} | ${(s.pass_rate * 100).toFixed(0)}% |`
    )
    .join("\n");

  return `# Eval Report — ${report.run_id}

- **Agent model:** \`${report.model}\`
- **Judge model:** \`${report.judge_model}\`
- **Started:** ${report.started_at}
- **Finished:** ${report.finished_at}

## Summary

**${report.passed} / ${report.total} cases passed (${passRate}%)**

| Engineering | Value |
|---|---|
| Total input tokens | ${report.totals.input_tokens.toLocaleString()} |
| Total output tokens | ${report.totals.output_tokens.toLocaleString()} |
| Estimated cost | $${report.totals.usd.toFixed(4)} |
| Average latency | ${avgLatency} ms |

## Pass rate by category

| Category | Passed | Pass rate |
|---|---|---|
${categoryLines}

---

## Per-case detail

${report.cases.map(renderCase).join("\n\n")}
`;
}

function renderCase(c: CaseResult): string {
  const status = c.passed ? "[PASS]" : "[FAIL]";
  const checksTable = c.checks
    .map(
      (chk) =>
        `| ${chk.status === "pass" ? "pass" : "FAIL"} | \`${chk.name}\` | ${chk.detail ?? ""} |`
    )
    .join("\n");

  const tools =
    c.tool_calls.length > 0
      ? c.tool_calls.map((t) => `\`${t.name}\``).join(" → ")
      : "_(none)_";

  let judgeBlock = "";
  if (c.judge) {
    const verdict = c.judge.status === "pass" ? "pass" : "FAIL";
    judgeBlock = `\n**Judge:** ${verdict} · score ${c.judge.score.toFixed(2)} — _${c.judge.reasoning}_\n`;
  }

  const TRUNCATE_AT = 2000;
  const outputBody =
    c.output_text.length > TRUNCATE_AT
      ? c.output_text.slice(0, TRUNCATE_AT) + `\n\n[truncated — full text in report.json, ${c.output_text.length - TRUNCATE_AT} more chars]`
      : c.output_text;

  return `### ${status}  ·  \`${c.case_id}\` (${c.category})

> ${c.input}

**Tools called:** ${tools}
**Iterations:** ${c.meta.iterations}  ·  **Tokens:** ${c.meta.input_tokens} in / ${c.meta.output_tokens} out  ·  **Cost:** $${c.meta.usd.toFixed(4)}  ·  **Latency:** ${c.meta.latency_ms} ms
${judgeBlock}
| | Check | Detail |
|---|---|---|
${checksTable}

<details><summary>Output</summary>

\`\`\`
${outputBody}
\`\`\`

</details>
`;
}
