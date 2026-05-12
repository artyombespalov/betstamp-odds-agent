"use client";

import { useState } from "react";
import { CONFIDENCE_BANDS, type BriefingPayloadType } from "@/lib/agent/briefing-schema";

interface Props {
  briefing: BriefingPayloadType;
}

type Severity = "low" | "medium" | "high";

export function BriefingCard({ briefing }: Props) {
  return (
    <article className="fade-up grid gap-7 rounded-xl border border-[--color-hairline] bg-[--color-surface] p-6 sm:p-8">
      <Hero overview={briefing.overview} />

      <Section
        title="Anomalies"
        count={briefing.anomalies.length}
        emptyHint="No anomalies flagged today."
      >
        <ul className="grid gap-3">
          {sortAnomalies(briefing.anomalies).map((a, i) => (
            <AnomalyRow key={i} anomaly={a} />
          ))}
        </ul>
      </Section>

      <Section
        title="Top values"
        count={briefing.top_values.length}
        emptyHint="No clear value opportunities tonight."
      >
        <ul className="grid gap-3">
          {briefing.top_values.map((v, i) => (
            <ValueRow key={i} value={v} />
          ))}
        </ul>
      </Section>

      <Section
        title="Sportsbook quality"
        subtitle="Lowest vig first — better prices on average."
      >
        <BookTable rankings={briefing.sportsbook_rankings} />
      </Section>

      {briefing.caveats.length > 0 && (
        <Section title="Caveats">
          <ul className="grid gap-1.5 text-[13.5px] text-[--color-ink-3]">
            {briefing.caveats.map((c, i) => (
              <li key={i} className="leading-relaxed">
                {c}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </article>
  );
}

// ----------------------------------------------------------------------
// Sub-components
// ----------------------------------------------------------------------

function Hero({ overview }: { overview: string }) {
  return (
    <header className="grid gap-2 border-b border-[--color-hairline] pb-6">
      <span className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-[--color-ink-4]">
        Today&apos;s briefing
      </span>
      <h2 className="font-serif text-[26px] leading-[1.18] tracking-tight text-[--color-ink] sm:text-[28px]">
        Slate overview
      </h2>
      <p className="mt-1 text-[15px] leading-[1.65] text-[--color-ink-2]">{overview}</p>
    </header>
  );
}

function Section({
  title,
  subtitle,
  count,
  emptyHint,
  children,
}: {
  title: string;
  subtitle?: string;
  count?: number;
  emptyHint?: string;
  children: React.ReactNode;
}) {
  const isEmpty = count === 0;
  return (
    <section>
      <header className="mb-3 flex items-baseline gap-2.5">
        <h3 className="font-serif text-[18px] tracking-tight text-[--color-ink]">{title}</h3>
        {typeof count === "number" && (
          <span className="font-mono text-[10.5px] tracking-tight text-[--color-ink-4]">
            {count}
          </span>
        )}
        {subtitle && <span className="text-[12px] text-[--color-ink-3]">— {subtitle}</span>}
      </header>
      {isEmpty ? (
        <p className="text-[13.5px] italic text-[--color-ink-4]">{emptyHint}</p>
      ) : (
        children
      )}
    </section>
  );
}

function AnomalyRow({
  anomaly,
}: {
  anomaly: BriefingPayloadType["anomalies"][number];
}) {
  const [open, setOpen] = useState(anomaly.severity === "high");
  return (
    <li
      className={`group rounded-md border-l-2 ${severityBorder(
        anomaly.severity
      )} bg-[--color-surface-2] transition-colors hover:bg-[--color-surface-3]`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="grid w-full gap-1 px-4 py-3 text-left"
      >
        <span className="flex items-center gap-2 text-[10.5px] uppercase tracking-[0.14em]">
          <SeverityChip severity={anomaly.severity} />
          <span className="font-mono text-[--color-ink-4]">
            {anomaly.kind.replaceAll("_", " ")}
          </span>
          <ConfidenceBar value={anomaly.confidence} />
        </span>
        <span className="text-[14.5px] leading-snug text-[--color-ink]">
          {anomaly.headline}
        </span>
      </button>
      {open && (
        <p className="mb-3 px-4 text-[13.5px] leading-[1.6] text-[--color-ink-3]">
          {anomaly.detail}
        </p>
      )}
    </li>
  );
}

function ValueRow({
  value,
}: {
  value: BriefingPayloadType["top_values"][number];
}) {
  return (
    <li className="grid gap-1.5 rounded-md bg-[--color-surface-2] px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-[14.5px] leading-snug text-[--color-ink]">
          {value.headline}
        </span>
        <span className="flex items-center gap-2 font-mono text-[11.5px] tracking-tight text-[--color-ink-3]">
          <ConfidenceBar value={value.confidence} />
          {value.market} · {value.side} · {formatOdds(value.odds)} @ {value.sportsbook}
        </span>
      </div>
      <p className="text-[13px] leading-[1.6] text-[--color-ink-3]">{value.rationale}</p>
    </li>
  );
}

/**
 * Confidence pill — labeled, color-tinted badge showing the agent's
 * confidence in this specific flag. The label ("conf") removes ambiguity
 * (without it, a bare "82%" could read as "off-market by 82%" or any
 * other random percentage). Background is tinted by band so the color
 * carries the signal at-a-glance; text is the same band color saturated.
 */
function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(1, value));

  const band: "strong" | "moderate" | "weak" =
    pct >= CONFIDENCE_BANDS.strong
      ? "strong"
      : pct >= CONFIDENCE_BANDS.moderate
        ? "moderate"
        : "weak";

  const tone =
    band === "strong"
      ? "bg-[--color-conf-strong-bg] text-[--color-conf-strong-text] border-[--color-conf-strong-border]"
      : band === "moderate"
        ? "bg-[--color-conf-moderate-bg] text-[--color-conf-moderate-text] border-[--color-conf-moderate-border]"
        : "bg-[--color-conf-weak-bg] text-[--color-conf-weak-text] border-[--color-conf-weak-border]";

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-[2px] font-mono text-[11px] tabular-nums ${tone}`}
      title={`Agent confidence: ${(pct * 100).toFixed(0)}% (${band})`}
    >
      <span className="text-[9.5px] uppercase tracking-[0.12em] opacity-75">conf</span>
      <span className="font-semibold">{(pct * 100).toFixed(0)}%</span>
    </span>
  );
}

function BookTable({
  rankings,
}: {
  rankings: BriefingPayloadType["sportsbook_rankings"];
}) {
  return (
    <ol className="grid divide-y divide-[--color-hairline] overflow-hidden rounded-md border border-[--color-hairline]">
      {rankings.map((r) => (
        <li
          key={r.sportsbook}
          className="grid grid-cols-[2rem_1fr_auto] items-baseline gap-x-3 px-4 py-2.5 odd:bg-[--color-surface-2]"
        >
          <span className="font-mono text-[11px] text-[--color-ink-4]">{r.rank}.</span>
          <span className="text-[13.5px] text-[--color-ink]">{r.sportsbook}</span>
          <span className="font-mono text-[12.5px] tabular-nums text-[--color-ink-2]">
            {r.mean_vig_pct.toFixed(2)}%
          </span>
          {r.note && (
            <span className="col-start-2 -mt-0.5 text-[12px] italic text-[--color-ink-4]">
              {r.note}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

function SeverityChip({ severity }: { severity: Severity }) {
  return (
    <span
      className={`rounded-sm px-1.5 py-px font-mono text-[10px] tracking-[0.14em] ${severityChip(
        severity
      )}`}
    >
      {severity}
    </span>
  );
}

function sortAnomalies(
  list: BriefingPayloadType["anomalies"]
): BriefingPayloadType["anomalies"] {
  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2 };
  return [...list].sort((a, b) => order[a.severity] - order[b.severity]);
}

function formatOdds(odds: number): string {
  return odds > 0 ? `+${odds}` : String(odds);
}

function severityBorder(s: Severity): string {
  if (s === "high") return "border-[--color-severity-high-border]";
  if (s === "medium") return "border-[--color-severity-medium-border]";
  return "border-[--color-severity-low-border]";
}

function severityChip(s: Severity): string {
  if (s === "high")
    return "bg-[--color-severity-high-bg] text-[--color-severity-high-text]";
  if (s === "medium")
    return "bg-[--color-severity-medium-bg] text-[--color-severity-medium-text]";
  return "bg-[--color-severity-low-bg] text-[--color-severity-low-text]";
}
