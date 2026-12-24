/** What the app saves in one go: a text Claude Code may have changed meanwhile, a question with its person and day. */
import { invalid } from "../error.ts";
import type { Author, Owner } from "../model.ts";
import { addNote } from "./notes.ts";
import { ownerIds } from "./owners.ts";
import { type Picked, pickContact } from "./people.ts";
import { editQuestion, question, setExpected } from "./questions.ts";
import { epic, project, topic, updateEpic, updateProject, updateTopic } from "./records.ts";
import type { Store } from "./store.ts";
import { log } from "./timeline.ts";

export interface TextSave {
  owner: Owner;
  field: "description" | "state";
  text: string;
  /** What the editor opened on, or what the human last chose to write over. */
  base: string;
}

/**
 * Writes a description or a state. When Claude Code wrote another meanwhile,
 * the human's stays and the other is kept: a Discussion entry of the topic, or
 * a note of the inbox for an epic and a project, which have no timeline.
 */
export function saveText(store: Store, { owner, field, text, base }: TextSave, author: Author): void {
  store.write(() => {
    const { level, id } = owner;
    if (level === "project" && field === "state") throw invalid("a project has no state");
    const record =
      level === "topic" ? topic(store, id) : level === "epic" ? epic(store, id) : { ...project(store, id), state: "" };
    const current = record[field];
    const next = text.trim();
    if (current === next) return;
    if (current !== base.trim() && current && record.updatedBy === "claude") {
      if (level === "topic") log(store, { topicId: id, kind: "discussion", text: current }, "claude");
      else addNote(store, { projectId: ownerIds(store, owner).projectId, text: current }, "claude");
    }
    const patch = { [field]: next };
    if (level === "topic") updateTopic(store, id, patch, author);
    else if (level === "epic") updateEpic(store, id, patch, author);
    else updateProject(store, id, patch, author);
  });
}

export interface QuestionRevision {
  id: number;
  text: string;
  askedTo: Picked;
  expectedOn: string | null;
}

export function reviseQuestion(store: Store, input: QuestionRevision, author: Author): void {
  store.write(() => {
    const { id, text, expectedOn } = input;
    const { projectId } = question(store, id);
    editQuestion(store, { id, text, askedTo: pickContact(store, input.askedTo, projectId, author) }, author);
    setExpected(store, { id, expectedOn }, author);
  });
}
