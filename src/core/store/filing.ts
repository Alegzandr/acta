/** What the app does with a note in one go: taken with its person, filed where the human picked. */

import type { Author, Note, Owner, Question, RecordRef } from "../model.ts";
import { titleFromNote } from "../note-title.ts";
import {
  addNote,
  fileNotes,
  note,
  noteToAnswer,
  noteToEntry,
  noteToQuestion,
  noteToTopic,
  setNoteAnswers,
} from "./notes.ts";
import { type Picked, pickContact, setReportTo } from "./people.ts";
import { findQuestions, question } from "./questions.ts";
import { createEpic, topic } from "./records.ts";
import type { Store } from "./store.ts";

export interface Captured {
  projectId: number;
  text: string;
  reportTo?: Picked;
  /** The question it answers. */
  answers?: number | null;
}

export function captureNote(store: Store, input: Captured, author: Author): number {
  const { projectId, text, reportTo = null, answers = null } = input;
  return store.write(() => {
    const id = addNote(store, { projectId, text }, author);
    // A question that is gone meanwhile loses its link, never the note.
    if (answers !== null && findQuestions(store, projectId).some((q) => q.id === answers)) {
      setNoteAnswers(store, { id, questionId: answers }, author);
    }
    const contactId = pickContact(store, reportTo, projectId, author);
    if (contactId !== null) setReportTo(store, { record: { kind: "note", id }, contactId }, author);
    return id;
  });
}

/** Where a note can go from the inbox. */
export type FilingPlace =
  /** The question the note answers. */
  | { kind: "answer" }
  | { kind: "topic"; epicId: number | null }
  | { kind: "epic" }
  | { kind: "entry"; topicId: number }
  | { kind: "question"; owner: Owner };

export interface Filed {
  /** What the filing made, which its undo sends to the trash. */
  created: RecordRef | null;
  /** The question as it was before the note answered it. */
  answered: Question | null;
  /** The topic it was logged in, when it took the person of the note. */
  carried: { kind: "topic"; id: number } | null;
  /** The note as it is now. */
  note: Note;
}

export function fileNoteAt(store: Store, { id, to }: { id: number; to: FilingPlace }, author: Author): Filed {
  return store.write(() => {
    const { text, projectId, answersId } = note(store, id);
    let created: RecordRef | null = null;
    let answered: Question | null = null;
    let carried: Filed["carried"] = null;
    switch (to.kind) {
      case "answer":
        if (answersId !== null) answered = question(store, answersId);
        noteToAnswer(store, { id }, author);
        break;
      case "topic": {
        const input = { id, epicId: to.epicId, title: titleFromNote(text), description: text };
        created = { kind: "topic", id: noteToTopic(store, input, author) };
        break;
      }
      case "epic":
        created = {
          kind: "epic",
          id: createEpic(store, { projectId, title: titleFromNote(text), description: text }, author),
        };
        fileNotes(store, { notes: [id], to: { level: "epic", id: created.id } }, author);
        break;
      case "entry": {
        const reportsTo = () => topic(store, to.topicId).report.to;
        const before = reportsTo();
        created = { kind: "entry", id: noteToEntry(store, { id, topicId: to.topicId }, author).id };
        if (before === null && reportsTo() !== null) carried = { kind: "topic", id: to.topicId };
        break;
      }
      case "question":
        created = { kind: "question", id: noteToQuestion(store, { id, owner: to.owner }, author) };
        break;
    }
    return { created, answered, carried, note: note(store, id) };
  });
}
