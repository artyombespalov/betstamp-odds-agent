"use client";

import type { AssistantTurn, Segment } from "../lib/conversation";
import { BriefingCard } from "./BriefingCard";
import { ToolCallPill } from "./ToolCallPill";

interface Props {
  turn: AssistantTurn;
}

export function AssistantMessage({ turn }: Props) {
  const showCursor = turn.status === "streaming";

  return (
    <div className="grid gap-3 fade-up">
      <Header />
      <div className="assistant-prose grid gap-3 text-[16px] text-[--color-ink-2]">
        {turn.segments.length === 0 && showCursor && (
          <span className="shimmer-text text-[15px]">Thinking…</span>
        )}
        {turn.segments.map((segment, i) => (
          <SegmentNode
            key={i}
            segment={segment}
            isLast={i === turn.segments.length - 1}
            isStreaming={showCursor}
          />
        ))}
      </div>

      {turn.status === "error" && turn.errorMessage && (
        <div className="rounded-md border border-[--color-severity-high-border] bg-[--color-severity-high-bg] px-3 py-2 text-[13px] text-[--color-severity-high-text]">
          {turn.errorMessage}
        </div>
      )}
    </div>
  );
}

function Header() {
  return (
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
  );
}

function SegmentNode({
  segment,
  isLast,
  isStreaming,
}: {
  segment: Segment;
  isLast: boolean;
  isStreaming: boolean;
}) {
  if (segment.kind === "text") {
    return (
      <div className="grid gap-1.5">
        {renderRichText(segment.text)}
        {isLast && isStreaming && (
          <span
            aria-hidden
            className="cursor-blink -mt-2 inline-block h-[1em] w-[2px] bg-[--color-ink-2]"
          />
        )}
      </div>
    );
  }
  if (segment.kind === "tool_call") {
    return <ToolCallPill segment={segment} />;
  }
  if (segment.kind === "briefing") {
    return <BriefingCard briefing={segment.payload} />;
  }
  return null;
}

/**
 * Lightweight markdown-ish renderer for the assistant prose.
 *
 * Supports paragraphs, `- ` bullet lists, `**bold**`, and `` `code` ``.
 * Strips out markdown the renderer doesn't speak — `#`/`##`/`###` headers
 * and `|...|` table rows — so the model's stray markdown doesn't leak
 * into the UI as raw characters. The system prompt also forbids these,
 * but defense-in-depth.
 */
function renderRichText(text: string): React.ReactNode {
  const cleaned = stripUnsupportedMarkdown(text);
  const paragraphs = cleaned.split(/\n{2,}/);
  return (
    <>
      {paragraphs.map((para, p) => (
        <ParagraphBlock key={p} text={para} />
      ))}
    </>
  );
}

function stripUnsupportedMarkdown(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const t = line.trim();
      // Drop horizontal rules and pure header lines.
      if (/^---+$/.test(t)) return "";
      // Demote markdown headers (#, ##, ###...) to bold so they're visible.
      const header = t.match(/^#{1,6}\s+(.*)$/);
      if (header) return `**${header[1]}**`;
      // Skip table separator rows.
      if (/^\|[\s|:-]+\|$/.test(t)) return "";
      return line;
    })
    .filter((line, i, arr) => !(line === "" && arr[i - 1] === ""))
    .join("\n");
}

function ParagraphBlock({ text }: { text: string }) {
  // Split into bullet groups + prose.
  const lines = text.split("\n");
  const blocks: { kind: "bullet" | "prose"; lines: string[] }[] = [];
  for (const line of lines) {
    const isBullet = /^\s*-\s+/.test(line);
    const last = blocks[blocks.length - 1];
    if (isBullet) {
      if (last?.kind === "bullet") last.lines.push(line.replace(/^\s*-\s+/, ""));
      else blocks.push({ kind: "bullet", lines: [line.replace(/^\s*-\s+/, "")] });
    } else {
      if (last?.kind === "prose") last.lines.push(line);
      else blocks.push({ kind: "prose", lines: [line] });
    }
  }

  return (
    <>
      {blocks.map((block, i) => {
        if (block.kind === "bullet") {
          return (
            <ul
              key={i}
              className="my-2 grid gap-1.5 pl-4 text-[16px] leading-[1.65] text-[--color-ink-2]"
            >
              {block.lines.map((line, j) => (
                <li key={j} className="relative pl-2">
                  <span
                    aria-hidden
                    className="absolute -left-2 top-[0.7em] h-1 w-1 rounded-full bg-[--color-ink-4]"
                  />
                  {renderInline(line)}
                </li>
              ))}
            </ul>
          );
        }
        const joined = block.lines.join(" ").trim();
        if (!joined) return null;
        return (
          <p key={i} className="text-[16px] leading-[1.7] text-[--color-ink-2]">
            {renderInline(joined)}
          </p>
        );
      })}
    </>
  );
}

function renderInline(text: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = re.exec(text))) {
    if (match.index > last) tokens.push(text.slice(last, match.index));
    const m = match[0];
    if (m.startsWith("**")) {
      tokens.push(
        <strong key={key++} className="font-semibold text-[--color-ink]">
          {m.slice(2, -2)}
        </strong>
      );
    } else if (m.startsWith("`")) {
      tokens.push(
        <code key={key++} className="font-mono text-[13px]">
          {m.slice(1, -1)}
        </code>
      );
    }
    last = match.index + m.length;
  }
  if (last < text.length) tokens.push(text.slice(last));
  return tokens;
}
