"use client";

import type { UserTurn } from "../lib/conversation";

interface Props {
  turn: UserTurn;
}

export function UserMessage({ turn }: Props) {
  return (
    <div className="flex justify-end fade-up">
      <div className="max-w-[85%] rounded-2xl border border-[--color-hairline-2] bg-[--color-surface-3] px-4 py-2.5 text-[15px] leading-snug text-[--color-ink]">
        <span className="whitespace-pre-wrap">{turn.content}</span>
      </div>
    </div>
  );
}
