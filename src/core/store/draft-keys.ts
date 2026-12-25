/** The local values that hold drafts (drafts.ts), for what moves with a record. */
import { type Owner, ownerId } from "../model.ts";
import type { Store } from "./store.ts";

/** Beside a draft, the version it was typed over: `draft.T-42.state.base`. */
export const BASE = ".base";

/** A question moved keeps what is being typed on it. A draft already there stays, and the other becomes a note. */
export function moveQuestionDrafts(store: Store, id: number, from: Owner, to: Owner): void {
  for (const field of ["question", "answer", "asked"]) {
    const [old, next] = [from, to].map((owner) => `draft.${ownerId(owner)}.${field}_${id}`) as [string, string];
    const text = store.localValue(old);
    if (text === null || store.localValue(next) !== null) continue;
    for (const part of ["", BASE]) {
      store.setLocalValue(next + part, store.localValue(old + part));
      store.setLocalValue(old + part, null);
    }
  }
}
