"use client";

import { useEffect, useRef, useState } from "react";

interface Props {
  onSend: (text: string) => void;
  disabled?: boolean;
  placeholder?: string;
  /** Status pill text shown to the left of the send button (e.g. "agent thinking…"). */
  status?: string | null;
}

export function Composer({ onSend, disabled, placeholder, status }: Props) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  // Autoresize: grow with content, capped at ~8 lines.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(Math.max(el.scrollHeight, 28), 200) + "px";
  }, [value]);

  function submit() {
    const text = value.trim();
    if (!text || disabled) return;
    onSend(text);
    setValue("");
  }

  function handleKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  }

  return (
    <div className="border-t border-[--color-hairline] bg-[--color-canvas] pb-5 pt-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="grid w-full"
      >
        <label htmlFor="composer-input" className="sr-only">
          Message the odds agent
        </label>
        <div className="grid grid-cols-[1fr_auto] items-end gap-3 rounded-2xl border border-[--color-hairline-2] bg-[--color-surface-2] px-4 py-3.5 shadow-[0_-4px_24px_rgba(0,0,0,0.35)] transition-colors focus-within:border-[--color-accent]/40">
          <textarea
            id="composer-input"
            ref={ref}
            rows={1}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKey}
            placeholder={placeholder ?? "Ask about tonight's slate, prices, or anomalies…"}
            disabled={disabled}
            className="min-h-[28px] resize-none bg-transparent text-[15.5px] leading-[1.55] text-[--color-ink] placeholder:text-[--color-ink-4] focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            aria-label="Send"
            disabled={disabled || value.trim().length === 0}
            className="grid h-10 w-10 place-items-center self-end rounded-full bg-[--color-accent] text-[--color-accent-on] transition-all hover:scale-[1.04] hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:scale-100"
          >
            <ArrowUp />
          </button>
        </div>
        <div className="mt-2.5 flex h-4 items-center justify-between text-[11.5px] text-[--color-ink-3]">
          <span>{status ? <span className="shimmer-text">{status}</span> : <>&nbsp;</>}</span>
          <span className="font-mono tracking-tight text-[--color-ink-4]">
            ↵ to send · ⇧↵ for newline
          </span>
        </div>
      </form>
    </div>
  );
}

function ArrowUp() {
  return (
    <svg
      viewBox="0 0 16 16"
      width={16}
      height={16}
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" />
    </svg>
  );
}
