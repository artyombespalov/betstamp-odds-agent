"use client";

interface Props {
  onGenerate: () => void;
  onPickSuggestion: (text: string) => void;
  disabled?: boolean;
}

const SUGGESTIONS = [
  "Which sportsbook should I avoid tonight?",
  "Are there any arbitrage opportunities?",
  "What does best line / no-vig actually mean?",
];

export function AgentIntro({ onGenerate, onPickSuggestion, disabled }: Props) {
  return (
    <div className="grid gap-6 fade-up">
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="grid h-6 w-6 place-items-center rounded-full border border-[--color-hairline] bg-[--color-surface-2] font-serif text-[12px] text-[--color-accent]"
        >
          ◆
        </span>
        <span className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-[--color-ink-4]">
          Odds Agent
        </span>
      </div>

      <div className="grid gap-4">
        <h1 className="max-w-2xl font-serif text-[28px] leading-[1.18] tracking-tight text-[--color-ink] sm:text-[34px]">
          I read the slate so you don&apos;t have to.
        </h1>
        <p className="max-w-2xl text-[15.5px] leading-[1.65] text-[--color-ink-2]">
          I&apos;m an analyst for tonight&apos;s NBA odds across 8 sportsbooks. I work in three modes:
        </p>
        <ul className="grid gap-2.5 text-[14.5px] leading-[1.55] text-[--color-ink-2]">
          <Capability label="Detect">
            stale lines, off-market prices, arbitrage opportunities — with the math behind each flag.
          </Capability>
          <Capability label="Analyze">
            best available price per side, vig per book, no-vig fair odds — show your work, every time.
          </Capability>
          <Capability label="Brief">
            one structured run-through of the whole slate, ready to act on before tip-off.
          </Capability>
          <Capability label="Calibrate">
            every flag carries a 0-100% confidence so you know which calls to trust on sight.
          </Capability>
        </ul>
      </div>

      <div className="mt-2 grid gap-3">
        <button
          type="button"
          onClick={onGenerate}
          disabled={disabled}
          className="accent-glow group inline-flex w-fit items-center gap-2.5 rounded-full bg-[--color-accent] px-6 py-3 text-[15px] font-semibold tracking-tight text-[--color-accent-on] transition-all hover:scale-[1.02] hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:scale-100"
        >
          <Spark />
          Generate today&apos;s briefing
        </button>
        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onPickSuggestion(s)}
              disabled={disabled}
              className="group inline-flex items-center gap-1.5 rounded-full border border-[--color-hairline-2] bg-[--color-surface-2] px-3.5 py-2 text-[13px] text-[--color-ink-2] transition-all hover:-translate-y-px hover:border-[--color-accent]/40 hover:bg-[--color-surface-3] hover:text-[--color-ink] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span
                aria-hidden
                className="text-[--color-ink-4] transition-colors group-hover:text-[--color-accent]"
              >
                ↗
              </span>
              {s}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Capability({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[5.5rem_1fr] items-baseline gap-x-3">
      <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-[--color-ink-4]">
        {label}
      </span>
      <span>{children}</span>
    </li>
  );
}

function Spark() {
  return (
    <svg
      viewBox="0 0 16 16"
      width={13}
      height={13}
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 1.5l1.6 4.4 4.4 1.6-4.4 1.6L8 13.5l-1.6-4.4-4.4-1.6 4.4-1.6L8 1.5z" />
    </svg>
  );
}
