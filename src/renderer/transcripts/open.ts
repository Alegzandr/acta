import type { Owner } from "../../core/model.ts";
import { store } from "../sessions.ts";

export interface Adding {
  /** A topic or an epic. */
  owner: Owner;
  /** Dropped on its page. */
  file?: File;
}

export const adding = store<Adding | null>(null);

/** The dialog that adds a transcript to a topic or an epic. */
export const openAddTranscript = (owner: Owner, file?: File) => adding.set({ owner, file });
