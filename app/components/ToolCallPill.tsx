"use client";

import { useState } from "react";
import type { ToolCallSegment } from "../lib/conversation";

interface Props {
  segment: ToolCallSegment;
}

export function ToolCallPill({ segment }: Props) {
  const [open, setOpen] = useState(false);

  const dot =
    segment.status === "pending"
      ? "bg-[--color-severity-medium-text] pulse-dot"
      : segment.status === "ok"
        ? "bg-[--color-accent]"
        : "bg-[--color-severity-high-text]";

  const summary = formatSummary(segment);
  const verb =
    segment.status === "pending"
      ? "Calling"
      : segment.status === "error"
        ? "Failed"
        : "Used";

  return (
    <span className="my-1.5 inline-flex max-w-full flex-col fade-up">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={`${verb} ${segment.name}, status ${segment.status}`}
        className="group inline-flex items-center gap-2 rounded-full border border-[--color-hairline] bg-[--color-surface-2] px-2.5 py-1 text-[13px] text-[--color-ink-2] transition-colors hover:border-[--color-hairline-2] hover:bg-[--color-surface-3]"
      >
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />
        <span className="font-mono text-[12px] tracking-tight text-[--color-ink]">
          {segment.name}
        </span>
        {summary && (
          <span className="text-[--color-ink-3]">·&nbsp;{summary}</span>
        )}
        <span
          className="ml-0.5 text-[10px] text-[--color-ink-4] transition-transform group-hover:text-[--color-ink-3]"
          aria-hidden
        >
          {open ? "−" : "+"}
        </span>
      </button>

      {open && (
        <span className="mt-2 grid gap-2 rounded-md border border-[--color-hairline] bg-[--color-surface] p-3">
          <Block label="input" value={segment.input} />
          {segment.result !== undefined && (
            <Block label="result" value={segment.result} />
          )}
        </span>
      )}
    </span>
  );
}

function Block({ label, value }: { label: string; value: unknown }) {
  return (
    <span className="grid gap-1">
      <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[--color-ink-4]">
        {label}
      </span>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-[--color-canvas] p-2.5 font-mono text-[11.5px] leading-relaxed text-[--color-ink-2]">
        {safeStringify(value)}
      </pre>
    </span>
  );
}

function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/** Short, human-readable summary that depends on the tool. */
function formatSummary(segment: ToolCallSegment): string | null {
  if (segment.status === "pending") return null;
  const result = segment.result as { ok?: boolean; data?: unknown; error?: { message?: string }; hint?: string } | undefined;

  if (segment.status === "error") {
    return result?.error?.message?.slice(0, 60) ?? "failed";
  }

  const data = result?.data;
  if (Array.isArray(data)) {
    const n = data.length;
    return `${n} ${n === 1 ? "result" : "results"}`;
  }
  if (data && typeof data === "object") {
    return summarizeObject(segment.name, data as Record<string, unknown>);
  }
  return null;
}

function summarizeObject(name: string, data: Record<string, unknown>): string | null {
  if (name === "get_market_summary" && "market" in data && "homeTeam" in data) {
    return `${String(data.homeTeam)} vs ${String(data.awayTeam)} (${String(data.market)})`;
  }
  if (name === "submit_briefing") return "briefing accepted";
  return null;
}
