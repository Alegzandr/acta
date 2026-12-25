/** Ticking a task of a stored text, as an edit of that text. */
import { invalid } from "../error.ts";
import type { Author, Owner } from "../model.ts";
import { type Tick, tickTask } from "../tasks.ts";
import { entry as kbEntry, update as updateKb } from "./kb.ts";
import { note, updateNote } from "./notes.ts";
import { putQuestion, question } from "./questions.ts";
import { epic, project, topic, updateEpic, updateProject, updateTopic } from "./records.ts";
import type { Store } from "./store.ts";
import { entry, updateEntry } from "./timeline.ts";

/** The text a task is in. */
export type TaskText =
  { kind: "description" | "state"; owner: Owner } | { kind: "entry" | "note" | "answer" | "kb"; id: number };

export interface TickInput {
  of: TaskText;
  tick: Tick;
}

interface Held {
  text: string;
  /** `item`: what the task says. */
  write(text: string, author: Author, item: string, checked: boolean): void;
}

function held(store: Store, of: TaskText): Held {
  switch (of.kind) {
    case "description":
    case "state": {
      const { kind, owner } = of;
      const { level, id } = owner;
      if (level === "topic") {
        return { text: topic(store, id)[kind], write: (text, by) => updateTopic(store, id, { [kind]: text }, by) };
      }
      if (level === "epic") {
        return { text: epic(store, id)[kind], write: (text, by) => updateEpic(store, id, { [kind]: text }, by) };
      }
      if (kind === "state") throw invalid("a project has no state");
      const { description } = project(store, id);
      return { text: description, write: (text, by) => updateProject(store, id, { description: text }, by) };
    }
    case "entry": {
      const { id, kind, text } = entry(store, of.id);
      if (kind === "system") throw invalid("an event is not edited");
      return { text, write: (next, by) => updateEntry(store, { id, kind, text: next }, by) };
    }
    case "note":
      return { text: note(store, of.id).text, write: (text, by) => updateNote(store, { id: of.id, text }, by) };
    case "answer": {
      const now = question(store, of.id);
      return { text: now.answer ?? "", write: (answer, by) => putQuestion(store, { ...now, answer }, by) };
    }
    case "kb": {
      const { id, rev, body } = kbEntry(store, of.id);
      return {
        text: body,
        write: (text, by, item, checked) =>
          updateKb(store, id, { expectedRev: rev, edit: { type: "task", text, item, checked } }, by),
      };
    }
    default:
      throw invalid("no such text");
  }
}

/** Whether the task can still be ticked: what an undo asks first. */
export const canTick = (store: Store, { of, tick }: TickInput): boolean => {
  const done = tickTask(held(store, of).text, tick);
  return done !== null && done !== "same";
};

/** "stale" when the task is no longer what was clicked: nothing is written then. */
export function tickText(store: Store, { of, tick }: TickInput, author: Author): "done" | "same" | "stale" {
  return store.write(() => {
    const { text, write } = held(store, of);
    const done = tickTask(text, tick);
    if (done === null) return "stale";
    if (done === "same") return "same";
    write(done.text, author, done.item, tick.checked);
    return "done";
  });
}
