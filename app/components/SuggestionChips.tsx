"use client";

interface Props {
  suggestions: string[];
  onPick: (text: string) => void;
  disabled?: boolean;
}

export function SuggestionChips({ suggestions, onPick, disabled }: Props) {
  if (suggestions.length === 0) return null;
  return (
    <div className="fade-up flex flex-wrap gap-2">
      {suggestions.map((s) => (
        <button
          key={s}
          type="button"
          disabled={disabled}
          onClick={() => onPick(s)}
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
  );
}
