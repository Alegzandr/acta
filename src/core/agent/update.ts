/**
 * `update`: a change to one record. Each kind says what it takes, and anything
 * else is refused before a write: a field that would be ignored is a mistake
 * the agent must see.
 */
import type { IsoDate } from "../date.ts";
import { invalid } from "../error.ts";
import { type Entry, noteFate, type Owner, ownerId, type RecordRef, refId, shortId } from "../model.ts";
import { dismissNotes, note, noteToAnswer, unfileNote, updateNote } from "../store/notes.ts";
import { contact, moveContact, place, setReported, setReportTo } from "../store/people.ts";
import {
  ANSWER_MAX,
  answer,
  dropQuestion,
  editQuestion,
  QUESTION_MAX,
  question,
  reopenQuestion,
  setExpected,
} from "../store/questions.ts";
import { epic, setDue, topic, updateEpic, updateTopic } from "../store/records.ts";
import { type Agent, checkOwner, checkProject, entryId, epicArg, idOf, projectOf, word } from "./agent.ts";
import type { Args } from "./args.ts";
import { dueAck, dueArg } from "./due.ts";
import { levelArg, levelWord, personArg } from "./people.ts";
import { BUDGET, checkLength, finish, LIMIT } from "./render.ts";
import { PROMOTE_HINT, priorityArg, promoteHint, statusArg } from "./timeline.ts";

type Change = Args["update"];
type Field = Exclude<keyof Change, "id">;

/** Whether the call gives a field other than those. */
const givesOther = (args: Change, ...allowed: Field[]) =>
  (Object.keys(args) as (keyof Change)[]).some(
    (name) => name !== "id" && args[name] !== undefined && !allowed.includes(name as Field),
  );
const gives = (args: Change, ...names: Field[]) => names.some((name) => args[name] !== undefined);

const WHAT = "id must be T-n, E-n, N-n, Q-n, C-n or P-n";
const byWords = { set: "by", cleared: "answer date cleared" };

export function update(agent: Agent, args: Change): string {
  projectOf(agent);
  const due = args.due === undefined ? undefined : dueArg(args.due);
  const id = (kind: RecordRef["kind"]) => idOf(kind, args.id);

  if (args.priority !== undefined && id("topic") === null) throw invalid("only a topic (T-n) has a priority");
  const questionId = id("question");
  if (questionId !== null) return updateQuestion(agent, questionId, args, due);
  const contactId = id("contact");
  if (contactId !== null) return updateContact(agent, contactId, args);
  if (args.level !== undefined) throw invalid("level is for contacts (C-n)");
  const noteId = id("note");
  if (noteId !== null && args.answer !== undefined) return answerFromNote(agent, noteId, args);
  if (gives(args, "asked_to", "answer", "log_decision")) {
    throw invalid("asked_to, answer and log_decision are for questions (Q-n)");
  }
  if (noteId !== null) return updateNoteRecord(agent, noteId, args, due);
  const projectId = id("project");
  if (projectId !== null) return updateProject(agent, projectId, args, due);
  for (const level of ["topic", "epic"] as const) {
    const found = id(level);
    if (found !== null) return updateWork(agent, { level, id: found }, args, due);
  }
  throw invalid(WHAT);
}

function updateProject(agent: Agent, id: number, args: Change, due: IsoDate | null | undefined): string {
  const owner = checkOwner(agent, { level: "project", id });
  if (gives(args, "report_to", "reported")) throw invalid("projects have no report_to");
  if (givesOther(args, "due")) throw invalid("a project takes only due here; edit the rest in Acta");
  if (due === undefined) throw invalid('nothing to change: pass due (YYYY-MM-DD, or "" to clear)');
  setDue(agent.store, { record: owner, dueOn: due }, agent.session.author);
  return finish(`ok ${ownerId(owner)} · ${dueAck(due, agent.session.today())}`, BUDGET.ack);
}

/** Who to report to: undefined when the call does not say, null to clear. */
function reportArg(agent: Agent, record: RecordRef, text: string | undefined): number | null | undefined {
  if (text === undefined) return undefined;
  const at = place(agent.store, record);
  checkProject(agent, at.projectId, refId(record));
  return personArg(agent, text, at, refId(record));
}

const reportAck = (contactId: number | null | undefined): string[] => {
  if (contactId === undefined) return [];
  return [contactId === null ? "report_to cleared" : `report to ${shortId("contact", contactId)} (existing contact)`];
};

/** A topic or an epic. */
function updateWork(
  agent: Agent,
  owner: Owner & { level: "topic" | "epic" },
  args: Change,
  due: IsoDate | null | undefined,
): string {
  const { store, session } = agent;
  const { author } = session;
  const record = { kind: owner.level, id: owner.id };
  const reportTo = reportArg(agent, record, args.report_to);
  const { title, description, state, reported } = args;
  if (title !== undefined) checkLength("title", title, LIMIT.title);
  if (description !== undefined) checkLength("description", description, LIMIT.description);
  if (state !== undefined) checkLength("state", state, LIMIT.state);
  checkOwner(agent, owner);
  const isTopic = owner.level === "topic";
  if (!isTopic && gives(args, "status", "epic")) {
    throw invalid("an epic has no status or epic; set those on its topics");
  }
  const status = statusArg(args.status);
  const priority = priorityArg(args.priority);
  const epicId = args.epic === undefined ? undefined : word(args.epic) === "none" ? null : epicArg(agent, args.epic);
  const names = ["title", "description", "state", "status", "priority", "epic"] as const;
  const fields = names.filter((name) => args[name] !== undefined);
  const before = isTopic ? topic(store, owner.id).status : null;
  store.write(() => {
    if (fields.length > 0) {
      if (isTopic) updateTopic(store, owner.id, { title, description, state, status, priority, epicId }, author);
      else updateEpic(store, owner.id, { title, description, state }, author);
    }
    if (due !== undefined) setDue(store, { record: owner, dueOn: due }, author);
    if (reportTo !== undefined) setReportTo(store, { record, contactId: reportTo }, author);
    if (reported !== undefined) setReported(store, { record, reported }, author);
  });

  const parts = [...(due === undefined ? [] : [dueAck(due, session.today())]), ...reportAck(reportTo)];
  if (reported !== undefined) {
    const { to } = (isTopic ? topic : epic)(store, owner.id).report;
    parts.push(!reported ? "not reported" : to ? `reported to ${shortId("contact", to.id)}` : "reported");
  }
  if (fields.length === 0 && parts.length === 0) {
    throw invalid(
      "nothing to change: pass title, description, state, status, priority, epic, due, report_to or reported",
    );
  }
  const hint = before ? promoteHint(agent, owner.id, before, status) : "";
  return finish(changedAck(ownerId(owner), fields, parts) + hint, BUDGET.ack + PROMOTE_HINT);
}

/** `ok T-4 updated: title, state · due cleared`. */
function changedAck(id: string, fields: readonly string[], parts: string[]): string {
  const updated = fields.length > 0 ? ` updated: ${fields.join(", ")}` : "";
  return [`ok ${id}${updated}`, ...parts].join(" · ");
}

function updateNoteRecord(agent: Agent, id: number, args: Change, due: IsoDate | null | undefined): string {
  const { store, session } = agent;
  const { author } = session;
  const name = shortId("note", id);
  const record = { kind: "note", id } as const;
  const contactId = reportArg(agent, record, args.report_to);
  const found = note(store, id);
  checkProject(agent, found.projectId, name);
  if (gives(args, "state", "epic")) {
    throw invalid("a note has no state or epic; file it with create(from_notes)");
  }
  if (due !== undefined) throw invalid("a note has no due date; set it on a topic, epic or project");
  if (args.reported !== undefined) {
    throw invalid("a note has no reported; set it on the topic or epic it became");
  }
  const text = args.description ?? args.title;
  const status = word(args.status);
  if (status !== undefined && status !== "open" && status !== "dismissed") {
    throw invalid("a note's status is open or dismissed");
  }
  if (text === undefined && status === undefined && contactId === undefined) {
    throw invalid("nothing to change: pass description (new text), status (open, dismissed) or report_to");
  }
  if (text !== undefined) checkLength("note", text, LIMIT.note);
  const fate = noteFate(found);
  if (status === "dismissed" && fate.kind !== "open") {
    if (!("id" in fate)) throw invalid(`${name} is already dismissed`);
    const kind = fate.kind === "topic" || fate.kind === "epic" ? fate.kind : "question";
    const how = { topic: "in", epic: "as", question: "with" }[kind];
    throw invalid(`${name} is filed ${how} ${shortId(kind, fate.id)}; put it back in the inbox first (status="open")`);
  }
  const reopened = status === "open" && fate.kind !== "open";
  store.write(() => {
    if (text !== undefined) updateNote(store, { id, text }, author);
    if (contactId !== undefined) setReportTo(store, { record, contactId }, author);
    if (reopened) unfileNote(store, id, author);
    if (status === "dismissed") dismissNotes(store, [id], author);
  });
  if (status === "open" && !reopened && text === undefined && contactId === undefined) {
    return `${name} is already in the inbox; nothing changed`;
  }
  const fields = [
    ...(text === undefined ? [] : ["text"]),
    ...(status === undefined
      ? []
      : [status === "dismissed" ? "dismissed" : reopened ? "back in the inbox" : "already in the inbox"]),
  ];
  return finish(changedAck(name, fields, reportAck(contactId)), BUDGET.ack + PROMOTE_HINT);
}

/** Its level only: the name and the details are the user's. */
function updateContact(agent: Agent, id: number, args: Change): string {
  const { store, session } = agent;
  const name = shortId("contact", id);
  const { projectId } = contact(store, id).level;
  if (projectId !== null) checkProject(agent, projectId, name);
  if (givesOther(args, "level")) {
    throw invalid("a contact takes only level here; its name and details are the user's, in Acta");
  }
  if (args.level === undefined) throw invalid("nothing to change: pass level (all, P-n or E-n)");
  const level = levelArg(agent, args.level);
  moveContact(store, { id, level }, session.author);
  return finish(`ok ${name} · level ${levelWord(level)}`, BUDGET.ack);
}

const NO_DECISION = (id: number, owner: Owner) =>
  invalid(`log_decision needs a question on a topic; ${shortId("question", id)} is on ${ownerId(owner)}`);

const loggedAck = (entry: Entry | null) => (entry ? [`logged ${entryId(entry)} decision`] : []);

/** A note that answers a question (request 26): the answer as the agent words it, and the note filed with it. */
function answerFromNote(agent: Agent, id: number, args: Change): string {
  const { store, session } = agent;
  const name = shortId("note", id);
  const found = note(store, id);
  checkProject(agent, found.projectId, name);
  if (givesOther(args, "answer", "log_decision")) throw invalid("with answer, a note takes only log_decision");
  if (found.answersId === null) throw invalid(`${name} answers no question; file it with create(from_notes)`);
  if (noteFate(found).kind !== "open") throw invalid(`${name} is no longer in the inbox`);
  const q = question(store, found.answersId);
  const text = args.answer?.trim() ?? "";
  if (!text) throw invalid("answer is empty; write what the note says the answer is");
  checkLength("answer", text, ANSWER_MAX);
  if (args.log_decision && q.owner.level !== "topic") throw NO_DECISION(q.id, q.owner);
  const { entry } = noteToAnswer(store, { id, answer: text, logDecision: args.log_decision }, session.author);
  const asked = shortId("question", q.id);
  const parts = [
    q.answer?.trim() ? `ok ${asked} replaced the answer from ${name}` : `ok ${asked} answered from ${name}`,
    ...loggedAck(entry),
    q.owner.level === "project" ? `${name} filed` : `${name} filed in ${ownerId(q.owner)}`,
  ];
  return finish(parts.join(" · "), BUDGET.ack);
}

const QUESTION_STATES = { open: "reopened", answered: "answered", dropped: "dropped" } as const;

function updateQuestion(agent: Agent, id: number, args: Change, due: IsoDate | null | undefined): string {
  const { store, session } = agent;
  const { author } = session;
  const name = shortId("question", id);
  const cur = question(store, id);
  checkProject(agent, cur.projectId, name);
  if (gives(args, "description", "state", "epic", "report_to", "reported")) {
    throw invalid("a question takes title, asked_to, due, status, answer and log_decision");
  }
  const { title: text, answer: given, log_decision: logDecision = false } = args;
  if (text !== undefined) checkLength("title", text, QUESTION_MAX);
  if (args.level !== undefined) throw invalid("level is for contacts (C-n)");
  const askedTo =
    args.asked_to === undefined
      ? undefined
      : personArg(agent, args.asked_to, place(store, { kind: "question", id }), name);
  if (given !== undefined) checkLength("answer", given, ANSWER_MAX);
  const wanted = word(args.status);
  const status = (["open", "answered", "dropped"] as const).find((s) => s === wanted);
  if (wanted !== undefined && !status) throw invalid("a question's status is open, answered or dropped");
  if (logDecision && status !== "answered") throw invalid('log_decision goes with status="answered"');
  if (logDecision && cur.owner.level !== "topic") throw NO_DECISION(id, cur.owner);
  if (given !== undefined && !status && cur.status !== "answered") {
    throw invalid(`${name} is ${cur.status}; pass status="answered" with the answer`);
  }
  if (given !== undefined && status && status !== "answered") {
    throw invalid('answer goes with status="answered"');
  }

  const entry = store.write(() => {
    if (text !== undefined || askedTo !== undefined) editQuestion(store, { id, text, askedTo }, author);
    if (due !== undefined) setExpected(store, { id, expectedOn: due }, author);
    if (status === "answered" || given !== undefined) {
      // Answered again without an answer, it keeps the one it has.
      return answer(store, { id, answer: given ?? cur.answer, logDecision }, author);
    }
    if (status === "dropped") dropQuestion(store, id, author);
    if (status === "open") reopenQuestion(store, id, author);
    return null;
  });

  let did = "";
  if (status && status !== cur.status) did = ` ${QUESTION_STATES[status]}`;
  else if (status && given === undefined && !logDecision) did = ` already ${status}`;
  const fields = [
    ...(text === undefined ? [] : ["title"]),
    ...(askedTo === undefined ? [] : ["asked_to"]),
    ...(given !== undefined && cur.status === "answered" ? ["answer"] : []),
  ];
  const parts = [
    ...(fields.length > 0 ? [`updated: ${fields.join(", ")}`] : []),
    ...loggedAck(entry),
    ...(due === undefined ? [] : [dueAck(due, session.today(), byWords)]),
  ];
  if (parts.length === 0 && !status) {
    throw invalid("nothing to change: pass title, asked_to, due, status or answer");
  }
  return finish([`ok ${name}${did}`, ...parts].join(" · "), BUDGET.ack);
}
