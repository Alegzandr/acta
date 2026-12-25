/** The notice of an import, and the pages of what it wrote. */
import type { RecordRef } from "../../core/model.ts";
import type { Route } from "../../shared/route.ts";
import { call } from "../data.ts";
import { type InboxView, inboxView, NEW_INBOX } from "../inbox/model.ts";
import { NEW_QUESTIONS, type QuestionsView, questionsView } from "../questions/open.ts";
import { presetView } from "../record/views.ts";

/** Quiet: a notice that could not be closed is still there to say so. */
export const closeNotice = (id: number): void => void call("imports.closeNotice", { id });

/** The page that shows a record, on it; null when it is gone. */
export async function routeOf({ kind, id }: RecordRef): Promise<Route | null> {
  switch (kind) {
    case "project":
    case "epic":
    case "topic":
    case "kb":
    case "contact":
      return { page: kind, id };
    case "entry": {
      const entry = await call("timeline.entry", { id });
      return "ok" in entry ? { page: "topic", id: entry.ok.topicId } : null;
    }
    case "question": {
      const question = await call("questions.question", { id });
      if ("error" in question) return null;
      const { owner } = question.ok;
      presetView<QuestionsView>(questionsView(owner), { ...NEW_QUESTIONS, filter: "all", chosen: id });
      return { page: "questions", owner };
    }
    case "note": {
      const note = await call("notes.note", { id });
      if ("error" in note) return null;
      const { projectId, filedAt } = note.ok;
      const filter = filedAt !== null ? "filed" : "open";
      presetView<InboxView>(inboxView(projectId), { ...NEW_INBOX, filter, chosen: id });
      return { page: "inbox", id: projectId };
    }
    default:
      return null;
  }
}
