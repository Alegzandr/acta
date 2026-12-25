/** Whose sessions, chat, browser and folders the views show for a page. */
import { useEffect } from "react";
import { type Owner, ownerId } from "../core/model.ts";
import type { Route } from "../shared/route.ts";
import { type PageId, pageOf } from "../shared/sessions.ts";
import { useApp } from "./context.ts";
import { store } from "./store.ts";

/** By transcript, the record it is on: its route does not say. */
const transcripts = store<Partial<Record<number, PageId>>>({});

/** A transcript stands for its project, epic or topic, once its page has told it. */
export const sessionPageOf = (route: Route | null): PageId =>
  route?.page === "transcript" ? (transcripts.get()[route.id] ?? null) : pageOf(route);

export function useSessionPage(): PageId {
  transcripts.use();
  return sessionPageOf(useApp().route);
}

export function useTranscriptOn(id: number, owner: Owner): void {
  const page = ownerId(owner);
  useEffect(() => {
    if (transcripts.get()[id] !== page) transcripts.set({ ...transcripts.get(), [id]: page });
  }, [id, page]);
}
