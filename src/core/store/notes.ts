/** The notes inbox, and what becomes of a note that leaves it. */
import { ActaError, invalid, notFound } from "../error.ts";
import {
  type AttachOwner,
  type Author,
  clampPage,
  type Entry,
  type Note,
  type Owner,
  ownerId,
  type Page,
  type PageRequest,
  shortId,
} from "../model.ts";
import { collapse } from "../text.ts";
import { newUuid } from "../time.ts";
import { carryFromNotes, returnToNote } from "./attachments.ts";
import { ownerIds } from "./owners.ts";
import { carryPerson } from "./people.ts";
import { answer, ask, QUESTION_MAX, question } from "./questions.ts";
import { createTopic, epic, project, topic } from "./records.ts";
import { contactRef, type ReportRow, reportContactCols, STAMP_COLS } from "./rows.ts";
import { required, type SqlValue, type Store } from "./store.ts";
import { log } from "./timeline.ts";
import { isTrashed } from "./trash-rows.ts";

const COLS = `id, project_id AS projectId, text, author, filed_topic_id AS filedTopicId, filed_epic_id AS filedEpicId,
  filed_at AS filedAt, filed_by AS filedBy, answers AS answersId, filed_question_id AS filedQuestionId,
  ${reportContactCols("notes")}, ${STAMP_COLS}`;

type NoteRow = Omit<Note, "reportTo"> & Pick<ReportRow, "reportId" | "reportName" | "reportTrashed">;

/** The notes that the end of a query selects. */
export const notesOf = (store: Store, rest: string, ...params: SqlValue[]): Note[] =>
  store
    .all<NoteRow>(`SELECT ${COLS} FROM notes ${rest}`, ...params)
    .map(({ reportId, reportName, reportTrashed, ...row }) => ({
      ...row,
      reportTo: contactRef({ reportId, reportName, reportTrashed }),
    }));

export function note(store: Store, id: number): Note {
  const [found] = notesOf(store, "WHERE id = ? AND deleted_at IS NULL", id);
  if (!found) throw notFound(shortId("note", id));
  return found;
}

export function addNote(store: Store, input: { projectId: number; text: string }, author: Author): number {
  const text = required("text", input.text);
  return store.write(() => {
    project(store, input.projectId);
    const now = Date.now();
    return store.run(
      `INSERT INTO notes (uuid, project_id, text, author, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      newUuid(now),
      input.projectId,
      text,
      author,
      now,
      now,
      author,
    ).id;
  });
}

export function updateNote(store: Store, input: { id: number; text: string }, author: Author): void {
  const text = required("text", input.text);
  store.write(() => {
    note(store, input.id);
    set(store, input.id, "text = ?", [text], author);
  });
}

function set(store: Store, id: number, columns: string, values: SqlValue[], author: Author, now = Date.now()): void {
  store.run(`UPDATE notes SET ${columns}, updated_at = ?, updated_by = ? WHERE id = ?`, ...values, now, author, id);
}

function pageOf(store: Store, projectId: number, rest: string, order: string, page?: PageRequest): Page<Note> {
  const { offset, limit } = clampPage(page);
  const where = `WHERE project_id = ? AND deleted_at IS NULL AND ${rest}`;
  return {
    items: notesOf(store, `${where} ORDER BY ${order} LIMIT ? OFFSET ?`, projectId, limit, offset),
    total: store.value<number>(`SELECT count(*) FROM notes ${where}`, projectId) ?? 0,
    offset,
  };
}

/** The project's notes not yet filed, newest first. */
export const inbox = (store: Store, projectId: number, page?: PageRequest) =>
  pageOf(store, projectId, "filed_at IS NULL", "created_at DESC, id DESC", page);

/** Those that left the inbox, last filed first. */
export const filedNotes = (store: Store, projectId: number, page?: PageRequest) =>
  pageOf(store, projectId, "filed_at IS NOT NULL", "filed_at DESC, id DESC", page);

// ---- filing ----

/**
 * Takes open notes out of the inbox, to `target` or nowhere in particular.
 * Read here, so that a note another process filed since is refused.
 */
function setFate(store: Store, ids: readonly number[], projectId: number, target: Owner | null, author: Author): void {
  const now = Date.now();
  for (const id of new Set(ids)) {
    const found = note(store, id);
    if (found.projectId !== projectId) {
      const other = target ? ownerId(target) : shortId("project", projectId);
      throw invalid(`${shortId("note", id)} belongs to another project than ${other}`);
    }
    if (found.filedAt !== null) {
      throw invalid(`${shortId("note", id)} is no longer in the inbox (filed or dismissed since)`);
    }
    set(
      store,
      id,
      "filed_topic_id = ?, filed_epic_id = ?, filed_at = ?, filed_by = ?, filed_entry_id = NULL, filed_question_id = NULL",
      [target?.level === "topic" ? target.id : null, target?.level === "epic" ? target.id : null, now, author],
      author,
      now,
    );
  }
}

export interface Filing {
  notes: readonly number[];
  to: Owner & { level: "topic" | "epic" };
}

/**
 * Files open notes under a topic or an epic of their project. It takes the
 * first note's contact when it has none, and the notes' files.
 */
export function fileNotes(store: Store, { notes, to }: Filing, author: Author): void {
  if (to.level !== "topic" && to.level !== "epic") throw invalid("notes are filed under a topic or an epic");
  const target = { kind: to.level, id: to.id };
  store.write(() => {
    const { projectId } = to.level === "topic" ? topic(store, to.id) : epic(store, to.id);
    setFate(store, notes, projectId, to, author);
    carryPerson(store, notes, target, author);
    carryFromNotes(store, notes, target, author);
  });
}

export interface NoteTopic {
  id: number;
  epicId?: number | null;
  title: string;
  description?: string;
}

/** Makes a topic of a note, in its project. */
export function noteToTopic(store: Store, { id, ...input }: NoteTopic, author: Author): number {
  return store.write(() => {
    const topicId = createTopic(store, { ...input, projectId: note(store, id).projectId }, author);
    fileNotes(store, { notes: [id], to: { level: "topic", id: topicId } }, author);
    return topicId;
  });
}

/** Files a note as a Discussion entry with its words and its author. The files go to the entry. */
export function noteToEntry(store: Store, { id, topicId }: { id: number; topicId: number }, author: Author): Entry {
  return store.write(() => {
    const { text, author: writer } = note(store, id);
    const entry = log(store, { topicId, kind: "discussion", text }, writer);
    setFate(store, [id], topic(store, topicId).projectId, { level: "topic", id: topicId }, author);
    carryPerson(store, [id], { kind: "topic", id: topicId }, author);
    store.run("UPDATE notes SET filed_entry_id = ? WHERE id = ?", entry.id, id);
    carryFromNotes(store, [id], { kind: "entry", id: entry.id }, author);
    return entry;
  });
}

/** Takes open notes of one project out of the inbox without filing them. */
export function dismissNotes(store: Store, notes: number[], author: Author): void {
  const [first] = notes;
  if (first === undefined) return;
  store.write(() => setFate(store, notes, note(store, first).projectId, null, author));
}

/** Back to the inbox, with its files. What the filing created stays. */
export function unfileNote(store: Store, id: number, author: Author): void {
  store.write(() => {
    note(store, id);
    set(
      store,
      id,
      "filed_topic_id = NULL, filed_epic_id = NULL, filed_at = NULL, filed_by = NULL, filed_question_id = NULL",
      [],
      author,
    );
    returnToNote(store, id, author);
  });
}

/**
 * The undo of `unfileNote`: the fate exactly as `before` held it, and the files
 * where the filing had put them. They stay on the note when that is in the trash.
 */
export function restoreNoteFate(store: Store, before: Note, author: Author): void {
  const { id, filedTopicId, filedEpicId } = before;
  store.write(() => {
    note(store, id);
    set(
      store,
      id,
      `filed_topic_id = ?, filed_epic_id = ?, filed_at = ?, filed_by = ?,
       filed_question_id = (SELECT id FROM questions WHERE id = ? AND deleted_at IS NULL)`,
      [filedTopicId, filedEpicId, before.filedAt, before.filedBy, before.filedQuestionId],
      author,
    );
    if (before.filedAt === null) return;
    const entryId = store.value<number>(
      `SELECT x.id FROM notes n JOIN entries x ON x.id = n.filed_entry_id
       WHERE n.id = ? AND x.deleted_at IS NULL AND x.topic_id IS ?`,
      id,
      filedTopicId,
    );
    let to: AttachOwner | null = null;
    if (entryId !== undefined) to = { kind: "entry", id: entryId };
    else if (filedTopicId !== null) to = { kind: "topic", id: filedTopicId };
    else if (filedEpicId !== null) to = { kind: "epic", id: filedEpicId };
    if (to && isTrashed(store, to) === false) carryFromNotes(store, [id], to, author);
  });
}

// ---- notes and questions (request 26) ----

const otherProject = (questionId: number, noteId: number) =>
  invalid(`${shortId("question", questionId)} belongs to another project than ${shortId("note", noteId)}`);

/** The question a note answers, or none. */
export function setNoteAnswers(store: Store, input: { id: number; questionId: number | null }, author: Author): void {
  const { id, questionId } = input;
  store.write(() => {
    const { projectId } = note(store, id);
    if (questionId !== null && question(store, questionId).projectId !== projectId) throw otherProject(questionId, id);
    set(store, id, "answers = ?", [questionId], author);
  });
}

/** The notes that hold what was answered to a question, until one is filed as its answer. Oldest first. */
export const notesAnswering = (store: Store, questionId: number): { id: number; text: string }[] =>
  store.all(
    `SELECT id, text FROM notes
     WHERE project_id = (SELECT project_id FROM questions WHERE id = ?) AND answers = ?
       AND filed_at IS NULL AND deleted_at IS NULL ORDER BY created_at, id`,
    questionId,
    questionId,
  );

function fileAsQuestion(store: Store, found: Note, questionId: number, owner: Owner, author: Author): void {
  setFate(store, [found.id], found.projectId, owner, author);
  store.run("UPDATE notes SET filed_question_id = ? WHERE id = ?", questionId, found.id);
}

export interface NoteAnswer {
  id: number;
  /** The note's own text when it is left out. */
  answer?: string;
  logDecision?: boolean;
}

/** Answers the question a note is about, and files the note with that question's owner. It keeps its files. */
export function noteToAnswer(
  store: Store,
  { id, answer: text, logDecision = false }: NoteAnswer,
  author: Author,
): { questionId: number; entry: Entry | null } {
  return store.write(() => {
    const found = note(store, id);
    const questionId = found.answersId;
    if (questionId === null) throw invalid(`${shortId("note", id)} answers no question`);
    const { owner, projectId } = question(store, questionId);
    if (projectId !== found.projectId) throw otherProject(questionId, id);
    const entry = answer(store, { id: questionId, answer: text ?? found.text, logDecision }, author);
    fileAsQuestion(store, found, questionId, owner, author);
    return { questionId, entry };
  });
}

/** Asks the note as a question of `owner`: its first characters on one line, asked of its contact if seen there. */
export function noteToQuestion(store: Store, { id, owner }: { id: number; owner: Owner }, author: Author): number {
  return store.write(() => {
    const found = note(store, id);
    if (ownerIds(store, owner).projectId !== found.projectId) {
      throw invalid(`${ownerId(owner)} belongs to another project than ${shortId("note", id)}`);
    }
    const text = [...collapse(found.text)].slice(0, QUESTION_MAX).join("");
    let questionId: number;
    try {
      questionId = ask(store, { owner, text, askedTo: found.reportTo?.id ?? null }, author);
    } catch (error) {
      const unseen = error instanceof ActaError && (error.code === "out_of_scope" || error.code === "not_found");
      if (!unseen) throw error;
      questionId = ask(store, { owner, text }, author);
    }
    fileAsQuestion(store, found, questionId, owner, author);
    return questionId;
  });
}
