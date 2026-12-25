/**
 * Questions (docs/design/data.md, request 18): what someone outside the work
 * must answer, on a project, an epic or a topic. A write to a question is a
 * write to its owner. They leave no system event: the question says who
 * asked, answered or dropped it, and a Decision entry is the deliberate way to
 * put an answer in the timeline.
 */

import { ANSWER_MAX, QUESTION_MAX } from "../../shared/limits.ts";
import { daysBetween, type IsoDate, parseIsoDate } from "../date.ts";
import { ActaError, invalid, notFound, oneOf } from "../error.ts";
import {
  type Author,
  type Entry,
  type Lift,
  type Owner,
  ownerId,
  type Question,
  type QuestionStatus,
  shortId,
} from "../model.ts";
import { collapse, length } from "../text.ts";
import { newUuid } from "../time.ts";
import { moveQuestionDrafts } from "./draft-keys.ts";
import { type OwnerRow, ownedBy, ownerIds, ownerOf, placeOfOwner, sameOwner, touch } from "./owners.ts";
import { checkRef, liftFor } from "./people.ts";
import { epic, moveTo, project, writeOrder } from "./records.ts";
import { contactRef, STAMP_COLS } from "./rows.ts";
import { required, type SqlValue, type Store } from "./store.ts";
import { entry, log } from "./timeline.ts";

export { ANSWER_MAX, QUESTION_MAX };

const STATUSES: readonly QuestionStatus[] = ["open", "answered", "dropped"];

const COLS = `id, project_id AS projectId, epic_id AS epicId, topic_id AS topicId, text,
  asked_contact_id AS askedId, (SELECT c.name FROM contacts c WHERE c.id = asked_contact_id) AS askedName,
  (SELECT c.deleted_at IS NOT NULL FROM contacts c WHERE c.id = asked_contact_id) AS askedTrashed,
  expected_on AS expectedOn, status, answer, resolved_at AS resolvedAt, resolved_by AS resolvedBy,
  decision_entry_id AS decisionEntryId, position, created_by AS createdBy, ${STAMP_COLS}`;

type QuestionRow = Omit<Question, "owner" | "askedTo"> &
  OwnerRow & { askedId: number | null; askedName: string | null; askedTrashed: number | null };

const select = (store: Store, rest: string, ...params: SqlValue[]): Question[] =>
  store
    .all<QuestionRow>(`SELECT ${COLS} FROM questions WHERE deleted_at IS NULL AND ${rest}`, ...params)
    .map(({ epicId, topicId, askedId, askedName, askedTrashed, ...row }) => ({
      ...row,
      owner: ownerOf({ projectId: row.projectId, epicId, topicId }),
      askedTo: contactRef({ reportId: askedId, reportName: askedName, reportTrashed: askedTrashed }),
    }));

function limited(what: string, text: string, max: number): string {
  const n = length(text);
  if (n > max) throw invalid(`${what} is ${n} chars; the limit is ${max}. Shorten it.`);
  return text;
}

/** One paragraph. */
function questionText(text: string): string {
  const line = collapse(text);
  if (!line) throw invalid("a question must not be empty");
  return limited("a question", line, QUESTION_MAX);
}

/** Empty is none: answered elsewhere. */
const answerText = (text: string | null | undefined) => limited("an answer", (text ?? "").trim(), ANSWER_MAX) || null;

function answerDay(day: string | null): IsoDate | null {
  const date = day === null ? null : parseIsoDate(day);
  if (day !== null && date === null) throw invalid("an answer date is a day as YYYY-MM-DD, in 2000 to 2099");
  return date;
}

// ---- reading ----

export function question(store: Store, id: number): Question {
  const [found] = select(store, "id = ?", id);
  if (!found) throw notFound(shortId("question", id));
  return found;
}

/** An owner's own questions: the open ones in order, then the closed ones, last closed first. */
export const questionsOf = (store: Store, owner: Owner): Question[] =>
  select(
    store,
    `${ownedBy(owner.level)}
     ORDER BY status <> 'open', CASE WHEN status = 'open' THEN position ELSE -resolved_at END, id`,
    owner.id,
  );

export interface QuestionFilter {
  /** None: every state. */
  statuses?: QuestionStatus[];
  /** The epic's own questions and those of its topics. */
  epicId?: number;
  /** Only this owner's own. */
  owner?: Owner;
  expectedBefore?: IsoDate;
  contactId?: number;
}

/** A project's questions by answer date, undated last, then by owner and order. */
export function findQuestions(store: Store, projectId: number, filter: QuestionFilter = {}): Question[] {
  const conditions = ["project_id = ?"];
  const params: SqlValue[] = [projectId];
  const add = (condition: string, ...values: SqlValue[]) => {
    conditions.push(condition);
    params.push(...values);
  };
  const { statuses = [], epicId, owner, expectedBefore, contactId } = filter;
  if (statuses.length > 0) add(`status IN (${statuses.map(() => "?").join(", ")})`, ...statuses);
  if (epicId !== undefined) {
    add(
      "(epic_id = ? OR topic_id IN (SELECT id FROM topics WHERE epic_id = ? AND deleted_at IS NULL))",
      epicId,
      epicId,
    );
  }
  if (owner) add(ownedBy(owner.level), owner.id);
  if (expectedBefore !== undefined) add("expected_on < ?", expectedBefore);
  if (contactId !== undefined) add("asked_contact_id = ?", contactId);
  return select(
    store,
    `${conditions.join(" AND ")}
     ORDER BY expected_on IS NULL, expected_on, topic_id IS NOT NULL, epic_id IS NOT NULL,
              coalesce(topic_id, epic_id, 0), position, id`,
    ...params,
  );
}

/** The open questions of every project by answer date, undated last. */
export const openQuestions = (store: Store): Question[] =>
  // By project, for the index: a closed question is not read.
  select(
    store,
    `status = 'open' AND project_id IN (SELECT id FROM projects WHERE deleted_at IS NULL)
     ORDER BY expected_on IS NULL, expected_on, id`,
  );

export interface OpenQuestions {
  topicId: number;
  open: number;
  overdue: number;
}

/** The open questions of each topic of a project that has some. */
export const openQuestionsByTopic = (store: Store, projectId: number, today: IsoDate): OpenQuestions[] =>
  store.all(
    `SELECT topic_id AS topicId, count(*) AS open, count(CASE WHEN expected_on < ? THEN 1 END) AS overdue
     FROM questions WHERE project_id = ? AND topic_id IS NOT NULL AND status = 'open' AND deleted_at IS NULL
     GROUP BY topic_id`,
    today,
    projectId,
  );

/** A project or an epic, with everything under it. */
export type Scope = Owner & { level: "project" | "epic" };

export function scopeIds(store: Store, scope: Scope): { projectId: number; epicId: number | null } {
  if (scope.level === "epic") return { projectId: epic(store, scope.id).projectId, epicId: scope.id };
  if (scope.level !== "project") throw invalid("a scope is a project or an epic");
  return { projectId: project(store, scope.id).id, epicId: null };
}

/** Open questions whose answer day has passed, at every level of the scope, the latest first. */
export function lateAnswers(store: Store, scope: Scope, today: IsoDate): { questionId: number; days: number }[] {
  const { projectId, epicId } = scopeIds(store, scope);
  const filter: QuestionFilter = { statuses: ["open"], expectedBefore: today, ...(epicId !== null && { epicId }) };
  return findQuestions(store, projectId, filter).map((q) => ({
    questionId: q.id,
    days: daysBetween(q.expectedOn as IsoDate, today),
  }));
}

// ---- writing ----

const nextPosition = (store: Store, owner: Owner) =>
  store.value<number>(
    `SELECT coalesce(max(position) + 1, 0) FROM questions WHERE ${ownedBy(owner.level)} AND deleted_at IS NULL`,
    owner.id,
  ) as number;

/** Writes the columns with the question's stamp, and its owner's. */
function set(store: Store, cur: Question, columns: string, values: SqlValue[], author: Author, now: number): void {
  store.run(
    `UPDATE questions SET ${columns}, updated_at = ?, updated_by = ? WHERE id = ?`,
    ...values,
    now,
    author,
    cur.id,
  );
  touch(store, cur.owner, author, now);
}

export interface NewQuestion {
  owner: Owner;
  text: string;
  askedTo?: number | null;
  expectedOn?: string | null;
}

export function ask(store: Store, input: NewQuestion, author: Author): number {
  const text = questionText(input.text);
  const expectedOn = answerDay(input.expectedOn ?? null);
  const { owner, askedTo = null } = input;
  return store.write(() => {
    const { projectId, epicId, topicId } = ownerIds(store, owner);
    if (askedTo !== null) checkRef(store, askedTo, placeOfOwner(store, owner), ownerId(owner));
    const now = Date.now();
    const { id } = store.run(
      `INSERT INTO questions (uuid, project_id, epic_id, topic_id, text, asked_contact_id, expected_on, status,
                              position, created_by, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
      newUuid(now),
      projectId,
      epicId,
      topicId,
      text,
      askedTo,
      expectedOn,
      nextPosition(store, owner),
      author,
      now,
      now,
      author,
    );
    touch(store, owner, author, now);
    return id;
  });
}

export interface QuestionEdit {
  id: number;
  text?: string;
  /** Null: asked of no one. */
  askedTo?: number | null;
}

export function editQuestion(store: Store, input: QuestionEdit, author: Author): void {
  store.write(() => {
    const cur = question(store, input.id);
    const was = cur.askedTo?.id ?? null;
    const text = input.text === undefined ? cur.text : questionText(input.text);
    const askedTo = input.askedTo === undefined ? was : input.askedTo;
    if (text === cur.text && askedTo === was) return;
    if (askedTo !== null && askedTo !== was) {
      checkRef(store, askedTo, placeOfOwner(store, cur.owner), shortId("question", cur.id));
    }
    set(store, cur, "text = ?, asked_contact_id = ?", [text, askedTo], author, Date.now());
  });
}

export function setExpected(store: Store, input: { id: number; expectedOn: string | null }, author: Author): void {
  const day = answerDay(input.expectedOn);
  store.write(() => {
    const cur = question(store, input.id);
    if (cur.expectedOn !== day) set(store, cur, "expected_on = ?", [day], author, Date.now());
  });
}

/** The Decision entry's text. Acta adds no words of its own. */
export const decisionBody = (text: string, answer: string | null) => (answer ? `> ${text}\n\n${answer}` : `> ${text}`);

export interface Answer {
  id: number;
  /** None: it was answered elsewhere. */
  answer?: string | null;
  /** Also adds a Decision entry to the topic, once. */
  logDecision?: boolean;
}

/** Answers a question, or corrects the answer: when and by whom it was answered stay. Returns the entry logged. */
export function answer(store: Store, input: Answer, author: Author): Entry | null {
  const text = answerText(input.answer);
  return store.write(() => {
    const cur = question(store, input.id);
    const logged = input.logDecision ? logDecision(store, cur, text, author) : null;
    const now = Date.now();
    const kept = cur.status === "answered";
    set(
      store,
      cur,
      `status = 'answered', answer = ?, resolved_at = ?, resolved_by = ?,
       decision_entry_id = coalesce(?, decision_entry_id)`,
      [text, kept ? cur.resolvedAt : now, kept ? cur.resolvedBy : author, logged?.id ?? null],
      author,
      now,
    );
    return logged;
  });
}

function logDecision(store: Store, { id, owner, text, decisionEntryId }: Question, answer: string | null, by: Author) {
  const name = shortId("question", id);
  if (owner.level !== "topic")
    throw invalid(`log_decision needs a question on a topic; ${name} is on ${ownerId(owner)}`);
  const before = decisionEntryId === null ? null : liveEntry(store, decisionEntryId);
  if (before) throw invalid(`${name} is already logged as ${shortId("topic", before.topicId)}#${before.seq}`);
  return log(store, { topicId: owner.id, kind: "decision", text: decisionBody(text, answer) }, by);
}

function liveEntry(store: Store, id: number): Entry | null {
  try {
    return entry(store, id);
  } catch (error) {
    if (error instanceof ActaError && error.code === "not_found") return null;
    throw error;
  }
}

/** Closes a question without an answer. */
export function dropQuestion(store: Store, id: number, author: Author): void {
  store.write(() => {
    const cur = question(store, id);
    if (cur.status === "dropped") return;
    const now = Date.now();
    set(store, cur, "status = 'dropped', resolved_at = ?, resolved_by = ?", [now, author], author, now);
  });
}

/** Back at the end of the open ones. The answer it had is kept. */
export function reopenQuestion(store: Store, id: number, author: Author): void {
  store.write(() => {
    const cur = question(store, id);
    if (cur.status === "open") return;
    const columns = "status = 'open', resolved_at = NULL, resolved_by = NULL, position = ?";
    set(store, cur, columns, [nextPosition(store, cur.owner)], author, Date.now());
  });
}

/** The columns of a new owner, in the question's project. */
function ownerFor(store: Store, cur: Question, owner: Owner): OwnerRow {
  const ids = ownerIds(store, owner);
  if (ids.projectId !== cur.projectId) {
    throw invalid(`${ownerId(owner)} belongs to another project than ${shortId("question", cur.id)}`);
  }
  return ids;
}

/** To another level of its project, at the end. Returns the contact widened so that the new owner sees it. */
export function moveQuestion(store: Store, { id, to }: { id: number; to: Owner }, author: Author): Lift[] {
  return store.write(() => {
    const cur = question(store, id);
    if (sameOwner(cur.owner, to)) return [];
    const { epicId, topicId } = ownerFor(store, cur, to);
    const now = Date.now();
    set(store, cur, "epic_id = ?, topic_id = ?, position = ?", [epicId, topicId, nextPosition(store, to)], author, now);
    touch(store, to, author, now);
    moveQuestionDrafts(store, id, cur.owner, to);
    return liftFor(store, { kind: "question", id }, author, now);
  });
}

/** Writes a question back exactly as `before` held it: the app's undo and redo. An imported one may pass the limits. */
export function putQuestion(store: Store, before: Question, author: Author): void {
  const text = required("text", before.text);
  store.write(() => {
    const cur = question(store, before.id);
    const { epicId, topicId } = ownerFor(store, cur, before.owner);
    const askedTo = before.askedTo?.id ?? null;
    const moved = !sameOwner(cur.owner, before.owner);
    if (askedTo !== null && askedTo !== cur.askedTo?.id) {
      checkRef(store, askedTo, placeOfOwner(store, before.owner), shortId("question", cur.id));
    }
    const now = Date.now();
    set(
      store,
      cur,
      `epic_id = ?, topic_id = ?, text = ?, asked_contact_id = ?, expected_on = ?, status = ?, answer = ?,
       resolved_at = ?, resolved_by = ?, decision_entry_id = ?, position = ?`,
      [
        epicId,
        topicId,
        text,
        askedTo,
        answerDay(before.expectedOn),
        oneOf("status", before.status, STATUSES),
        before.answer,
        before.resolvedAt,
        before.resolvedBy,
        before.decisionEntryId,
        // Arranged since, it stays where it is.
        moved || cur.status !== before.status ? before.position : cur.position,
      ],
      author,
      now,
    );
    touch(store, before.owner, author, now);
    if (moved) moveQuestionDrafts(store, cur.id, cur.owner, before.owner);
  });
}

/** Its place among its owner's open ones; -1 once closed. */
export const questionIndex = (store: Store, id: number): number =>
  questionsOf(store, question(store, id).owner)
    .filter((q) => q.status === "open")
    .findIndex((q) => q.id === id);

/** Moves an open question among its owner's open ones. */
export function reorderQuestion(store: Store, { id, index }: { id: number; index: number }, author: Author): void {
  store.write(() => {
    const cur = question(store, id);
    if (cur.status !== "open") throw invalid(`${shortId("question", id)} is closed; only open questions are reordered`);
    const open = questionsOf(store, cur.owner).filter((q) => q.status === "open");
    writeOrder(store, "questions", moveTo(open, id, index), Math.min(...open.map((q) => q.position)), author);
    touch(store, cur.owner, author, Date.now());
  });
}
