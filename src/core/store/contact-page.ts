/** What is open with a contact, wherever it is named (docs/design/components-contacts.md 5). */
import type { IsoDate } from "../date.ts";
import { type Note, type Place, type Question, type RecordRef, refId, type Status } from "../model.ts";
import { titleFromNote } from "../note-title.ts";
import { contactAny, contactUses, reportTargets } from "./people.ts";
import { findQuestions } from "./questions.ts";
import type { Store } from "./store.ts";

/** Something to tell them: a topic, an epic or a note of an inbox. */
export interface ToReport {
  record: RecordRef & { kind: "topic" | "epic" | "note" };
  title: string;
  place: Place;
  status: Status | null;
  dueOn: IsoDate | null;
}

export interface ContactWork {
  questions: Question[];
  report: ToReport[];
  /** Topics and epics already reported. */
  reported: ToReport[];
  /** Projects that name them. */
  projects: number;
}

const ofNote = ({ id, text, projectId }: Note): ToReport => ({
  record: { kind: "note", id },
  title: titleFromNote(text),
  place: { projectId, epicId: null },
  ...{ status: null, dueOn: null },
});

export function contactWork(store: Store, id: number): ContactWork {
  const uses = contactUses(store, contactAny(store, id).id);
  const projects = [...new Set(uses.map(({ place }) => place.projectId))].sort((a, b) => a - b);
  const report = projects.flatMap((projectId): ToReport[] => {
    const { topics, epics, notes } = reportTargets(store, { projectId, contactId: id });
    return [
      ...epics.map(({ id: epicId, title, dueOn }) => ({
        ...{ record: { kind: "epic" as const, id: epicId }, title, status: null, dueOn },
        place: { projectId, epicId },
      })),
      ...topics.map(({ id: topicId, title, status, dueOn, epicId }) => ({
        ...{ record: { kind: "topic" as const, id: topicId }, title, status, dueOn },
        place: { projectId, epicId },
      })),
      ...notes.map(ofNote),
    ];
  });
  const open = new Set(report.map(({ record }) => refId(record)));
  const reported = uses.flatMap(({ record, place, title, field }): ToReport[] => {
    const { kind, id: recordId } = record;
    if (field !== "report_to" || (kind !== "topic" && kind !== "epic")) return [];
    if (open.has(refId(record))) return [];
    return [{ record: { kind, id: recordId }, title, place, status: null, dueOn: null }];
  });
  return {
    questions: projects.flatMap((projectId) => findQuestions(store, projectId, { contactId: id })),
    ...{ report, reported, projects: projects.length },
  };
}
