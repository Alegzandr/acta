/** What a command asks of an entry's reader, which may only open with it. */
import { type RefObject, useLayoutEffect, useRef } from "react";
import { store } from "../store.ts";

export type Asked =
  /** Its title, to type: "new" for the entry just made. */
  | ("new" | "rename")
  | ("reveal" | "generate" | "password" | "env_paste" | "env_import" | "file")
  /** To the list: to choose it. */
  | "choose";

const asks = store<{ id: number; what: Asked; at: number } | null>(null);
/** One that no reader took is no longer meant when the entry is opened later. */
const MEANT_MS = 5_000;

export const ask = (id: number, what: Asked): void => asks.set({ id, what, at: Date.now() });

/** Taken by the reader on screen only: a narrow list keeps one that is hidden. */
export function useAsked(
  id: number,
  box: RefObject<HTMLElement | null>,
  answers: Partial<Record<Asked, () => void>>,
): void {
  const latest = useRef(answers);
  latest.current = answers;
  const asked = asks.use();
  // Before it is drawn: a new entry never shows its title first.
  useLayoutEffect(() => {
    if (asked?.id !== id) return;
    const answer = latest.current[asked.what];
    if (!answer || !box.current?.checkVisibility()) return;
    asks.set(null);
    if (Date.now() - asked.at < MEANT_MS) answer();
  }, [asked, id, box]);
}

/** The entry the list is asked to choose, once. */
export function useChosen(among: readonly number[], choose: (id: number) => void): void {
  const latest = useRef(choose);
  latest.current = choose;
  const asked = asks.use();
  const there = asked?.what === "choose" && among.includes(asked.id) ? asked.id : null;
  useLayoutEffect(() => {
    if (there === null) return;
    asks.set(null);
    latest.current(there);
  }, [there]);
}
