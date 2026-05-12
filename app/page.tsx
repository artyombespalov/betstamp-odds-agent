"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentIntro } from "./components/AgentIntro";
import { AssistantMessage } from "./components/AssistantMessage";
import { Composer } from "./components/Composer";
import { SuggestionChips } from "./components/SuggestionChips";
import { UserMessage } from "./components/UserMessage";
import {
  applyEventToTurn,
  newAssistantTurn,
  newUserTurn,
  toApiMessages,
  type AssistantTurn,
  type BriefingSegment,
  type StreamEvent,
  type Turn,
} from "./lib/conversation";
import { ThemeToggle } from "./components/ThemeToggle";
import {
  CHAT_FALLBACK_SUGGESTIONS,
  GENERATE_BRIEFING_CHIP,
  filterUnusedSuggestions,
  suggestionsFromBriefing,
} from "./lib/suggestions";
import { readNdjsonStream } from "@/lib/api/stream-client";
import type { BriefingPayloadType } from "@/lib/agent/briefing-schema";

export default function Home() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollAnchorRef = useRef<HTMLDivElement>(null);

  // Auto-scroll the message area to the latest activity on new content.
  useEffect(() => {
    const anchor = scrollAnchorRef.current;
    if (!anchor) return;
    // scrollIntoView with `nearest` keeps user-initiated scroll-up sticky
    // (only scrolls if the anchor is below the viewport).
    anchor.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [turns]);

  // Cleanup on unmount.
  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  // ---- Latest briefing payload (used as grounding context for chat) ----
  const latestBriefing: BriefingPayloadType | null = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i--) {
      const t = turns[i];
      if (t?.role !== "assistant") continue;
      const briefingSeg = t.segments.find(
        (s): s is BriefingSegment => s.kind === "briefing"
      );
      if (briefingSeg) return briefingSeg.payload;
    }
    return null;
  }, [turns]);

  // ---- Suggestions to surface after the latest assistant turn ----
  // Builds a pool from the briefing context (or fallback if none),
  // filters by significant-word overlap with what the user already asked,
  // and ALWAYS includes "Generate today's briefing" at the top when no
  // briefing has been generated yet — so that path stays accessible if
  // the user skipped the intro CTA.
  const suggestions = useMemo(() => {
    if (busy) return [];
    const last = turns[turns.length - 1];
    if (!last || last.role !== "assistant" || last.status !== "done") return [];

    const basePool = latestBriefing
      ? suggestionsFromBriefing(latestBriefing)
      : CHAT_FALLBACK_SUGGESTIONS;
    const pool = latestBriefing ? basePool : [GENERATE_BRIEFING_CHIP, ...basePool];

    const userMessages = turns
      .filter((t): t is typeof turns[number] & { role: "user" } => t.role === "user")
      .map((t) => t.content);

    return filterUnusedSuggestions(pool, userMessages, 4);
  }, [turns, busy, latestBriefing]);

  // ---- Stream consumer (shared by briefing + chat) ----
  const consumeStream = useCallback(
    async (
      response: Response,
      assistantTurnId: string,
      onStatus: (s: string | null) => void
    ) => {
      for await (const event of readNdjsonStream<StreamEvent>(response.body)) {
        if (abortRef.current?.signal.aborted) return;
        // Surface a friendly status line based on what's currently happening.
        if (event.type === "iteration") onStatus(`agent thinking · turn ${event.n}`);
        if (event.type === "tool_use") onStatus(`calling ${event.name}…`);
        if (event.type === "tool_result") onStatus(null);

        setTurns((prev) =>
          prev.map((t) =>
            t.id === assistantTurnId && t.role === "assistant"
              ? applyEventToTurn(t, event)
              : t
          )
        );
      }
    },
    []
  );

  // ---- Start a briefing run ----
  const generateBriefing = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const userTurn = newUserTurn("Generate today's briefing.");
    const assistantTurn = newAssistantTurn();
    setTurns((prev) => [...prev, userTurn, assistantTurn]);
    setBusy(true);
    setStatusLine("starting briefing run…");

    try {
      const response = await fetch("/api/brief", {
        method: "POST",
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        markErrored(setTurns, assistantTurn.id, body?.error?.message ?? `HTTP ${response.status}`);
        return;
      }
      await consumeStream(response, assistantTurn.id, setStatusLine);
    } catch (e) {
      if (controller.signal.aborted) return;
      markErrored(setTurns, assistantTurn.id, e instanceof Error ? e.message : String(e));
    } finally {
      if (abortRef.current === controller) {
        setBusy(false);
        setStatusLine(null);
        abortRef.current = null;
      }
    }
  }, [consumeStream]);

  // ---- Send a chat message ----
  const sendMessage = useCallback(
    async (text: string) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const userTurn = newUserTurn(text);
      const assistantTurn = newAssistantTurn();
      const nextTurns = [...turns, userTurn, assistantTurn];
      setTurns(nextTurns);
      setBusy(true);
      setStatusLine("agent thinking…");

      try {
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: toApiMessages([...turns, userTurn]),
            ...(latestBriefing ? { briefing: latestBriefing } : {}),
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          markErrored(setTurns, assistantTurn.id, body?.error?.message ?? `HTTP ${response.status}`);
          return;
        }
        await consumeStream(response, assistantTurn.id, setStatusLine);
      } catch (e) {
        if (controller.signal.aborted) return;
        markErrored(setTurns, assistantTurn.id, e instanceof Error ? e.message : String(e));
      } finally {
        if (abortRef.current === controller) {
          setBusy(false);
          setStatusLine(null);
          abortRef.current = null;
        }
      }
    },
    [turns, latestBriefing, consumeStream]
  );

  // ---- Route a chip click: special generate chip vs regular chat message ----
  const handleChipPick = useCallback(
    (text: string) => {
      if (text === GENERATE_BRIEFING_CHIP) {
        generateBriefing();
      } else {
        sendMessage(text);
      }
    },
    [generateBriefing, sendMessage]
  );

  // ---- Render ----
  return (
    <main className="relative flex h-screen w-full flex-col">
      <div className="mx-auto w-full max-w-3xl px-4 sm:px-6">
        <Header />
      </div>

      {/* Scroll area — owns its own overflow so the composer below cannot overlap. */}
      <div className="flex-1 overflow-y-auto">
        <section className="mx-auto w-full max-w-3xl px-4 pb-10 pt-8 sm:px-6 sm:pt-10">
          {turns.length === 0 ? (
            <AgentIntro
              onGenerate={generateBriefing}
              onPickSuggestion={sendMessage}
              disabled={busy}
            />
          ) : (
            <ol className="grid gap-8">
              {turns.map((t) => (
                <li key={t.id}>
                  {t.role === "user" ? (
                    <UserMessage turn={t} />
                  ) : (
                    <AssistantMessage turn={t} />
                  )}
                </li>
              ))}
            </ol>
          )}

          {suggestions.length > 0 && (
            <div className="mt-6">
              <SuggestionChips
                suggestions={suggestions}
                onPick={handleChipPick}
                disabled={busy}
              />
            </div>
          )}

          <div ref={scrollAnchorRef} aria-hidden className="h-px" />
        </section>
      </div>

      {/* Composer is below the scroll area, never overlaps content. */}
      <div className="mx-auto w-full max-w-3xl px-4 sm:px-6">
        <Composer
          onSend={sendMessage}
          disabled={busy}
          status={statusLine}
          placeholder={
            turns.length === 0
              ? "Or ask anything about tonight's odds…"
              : "Ask a follow-up…"
          }
        />
      </div>
    </main>
  );
}

function Header() {
  return (
    <header className="flex items-center justify-between border-b border-[--color-hairline] py-4">
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden
          className="grid h-7 w-7 place-items-center rounded-md bg-[--color-accent-dim] font-serif text-[14px] text-[--color-accent]"
        >
          ◆
        </span>
        <div className="grid leading-tight">
          <span className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-[--color-ink-4]">
            Betstamp
          </span>
          <span className="font-serif text-[15.5px] text-[--color-ink]">Odds Agent</span>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className="hidden font-mono text-[10.5px] uppercase tracking-[0.18em] text-[--color-ink-4] sm:inline">
          NBA · 8 books
        </span>
        <ThemeToggle />
      </div>
    </header>
  );
}

function markErrored(
  setTurns: React.Dispatch<React.SetStateAction<Turn[]>>,
  id: string,
  message: string
) {
  setTurns((prev) =>
    prev.map((t) =>
      t.id === id && t.role === "assistant"
        ? ({ ...t, status: "error", errorMessage: message } satisfies AssistantTurn)
        : t
    )
  );
}
