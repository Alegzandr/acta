import type { Owner } from "../../core/model.ts";
import { store } from "../store.ts";

export interface Adding {
  owner: Owner;
  /** Dropped on its page. */
  file?: File;
}

export const adding = store<Adding | null>(null);

/** The dialog that adds a transcript to a project, an epic or a topic. */
export const openAddTranscript = (owner: Owner, file?: File) => adding.set({ owner, file });
