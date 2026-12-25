/** `find`: records by words, by filter, by date or by person, a line each. */
import type { IsoDate } from "../date.ts";
import { invalid } from "../error.ts";
import {
  type Attachment,
  type EpicSummary,
  isOpen,
  type Note,
  type Place,
  type Question,
  type QuestionStatus,
  type RecordRef,
  type Report,
  type Status,
  shortId,
  type TopicSummary,
} from "../model.ts";
import { inbox } from "../store/notes.ts";
import { contact, contactsVisible, NAME_MAX, place, reportTargets } from "../store/people.ts";
import { findQuestions, type QuestionFilter } from "../store/questions.ts";
import { epics, topic, topics } from "../store/records.ts";
import { type SearchKind, SNIPPET_CLOSE, SNIPPET_OPEN, search } from "../store/search.ts";
import { entry } from "../store/timeline.ts";
import { length, personKey } from "../text.ts";
import { type Agent, entryId, epicArg, ifThere, projectOf, word } from "./agent.ts";
import type { Args } from "./args.ts";
import { OPEN_STATUSES } from "./brief.ts";
import { dueCutoff, dueSegment, isOverdue, shortDueSegment } from "./due.ts";
import { filesByOwner, filesJson, filesSegment } from "./files.ts";
import {
  contactLine,
  cutWords,
  epicReport,
  findPerson,
  isUnderWay,
  levelWord,
  noteReport,
  questionLine,
  topicReport,
  UnknownPerson,
} from "./people.ts";
import { BUDGET, checkLength, clipLine, FENCE_COST, fenced, fitting, LIMIT, plural } from "./render.ts";
import { prioritySegment, statusArg } from "./timeline.ts";

/** A record found: its line for the agent, its fields for `--json`. */
interface Hit {
  line: string;
  json: Record<string, unknown>;
}

interface Found {
  hits: Hit[];
  total: number;
  /** Said instead of hits. */
  note?: string;
  /** Before the hits: who `person` is. */
  head?: string[];
}

interface Window {
  offset: number;
  limit: number;
}

export function find(agent: Agent, args: Args["find"]): string {
  const { hits, total, note, head = [], offset } = findPage(agent, args);
  if (note) return fenced({ body: note }, BUDGET.find);
  if (hits.length === 0 && head.length === 0) return "0 hits";
  const lines = [...head, ...hits.map((hit) => hit.line)];
  const shown = fitting(lines, BUDGET.find - 60 - FENCE_COST);
  const end = offset + Math.max(0, shown - head.length);
  const foot = end < total ? `${offset + 1}-${end} of ${total} · more: cursor=${end}` : plural(total, "hit");
  return fenced({ body: lines.slice(0, shown).join("\n"), foot }, BUDGET.find);
}

/** For scripts: the same page. */
export function findJson(agent: Agent, args: Args["find"]): string {
  const { hits, total, note, head = [], offset } = findPage(agent, args);
  const end = offset + hits.length;
  return JSON.stringify({
    hits: hits.map((hit) => hit.json),
    total,
    next_cursor: end < total ? end : null,
    ...(note && { note }),
    ...(head.length > 0 && { person: head.join("\n") }),
  });
}

const KINDS = ["topic", "epic", "note", "entry", "question", "contact"] as const;
type Kind = (typeof KINDS)[number];

function findPage(agent: Agent, args: Args["find"]): Found & { offset: number } {
  const projectId = projectOf(agent);
  const window = { offset: Math.max(0, args.cursor ?? 0), limit: Math.min(20, Math.max(1, args.limit ?? 8)) };
  const kind = KINDS.find((k) => k === word(args.kind));
  if (args.kind !== undefined && !kind) {
    throw invalid("kind must be topic, epic, note, entry, question or contact");
  }
  const query = args.query?.trim() || undefined;
  return { ...findBy(agent, projectId, args, kind, query, window), offset: window.offset };
}

function findBy(
  agent: Agent,
  projectId: number,
  args: Args["find"],
  kind: Kind | undefined,
  query: string | undefined,
  window: Window,
): Found {
  const { due, person, status } = args;
  if (person !== undefined) {
    checkLength("person", person, NAME_MAX);
    if ([args.query, due, args.epic, status].some((given) => given !== undefined)) {
      throw invalid("person lists everything open naming them; it takes only kind");
    }
    if (kind === "entry" || kind === "contact") {
      throw invalid("person applies to questions, topics, epics and notes");
    }
    return findWithPerson(agent, projectId, person, kind, window);
  }
  if (kind === "contact") {
    if ([due, args.epic, status].some((given) => given !== undefined)) {
      throw invalid("kind=contact takes only query");
    }
    return findContacts(agent, projectId, query, window);
  }
  if (query !== undefined) checkLength("query", query, LIMIT.query);
  const epicId = args.epic === undefined ? undefined : epicArg(agent, args.epic);
  const before = due === undefined ? undefined : dueCutoff(due, agent.session.today());
  if (kind === "question") return questions(agent, projectId, { status: word(status), query, epicId, before }, window);

  const statuses = statusFilter(status);
  if (before !== undefined) {
    if (query !== undefined) throw invalid("due lists by date and does not take a query");
    if (kind === "note" || kind === "entry") throw invalid("due applies to topics and epics");
    const onlyTopics = kind === "topic" || epicId !== undefined || !["open", "all", undefined].includes(word(status));
    const open = (statuses ?? OPEN_STATUSES).filter(isOpen);
    return dueRecords(agent, projectId, { before, open: kind === "epic" ? [] : open, onlyTopics, epicId }, window);
  }
  if (query !== undefined) {
    return matching(
      agent,
      projectId,
      { query, kind, epicId, statuses: status === undefined ? undefined : statuses },
      window,
    );
  }
  switch (kind) {
    case "note":
      return notes(agent, projectId, window);
    case "epic": {
      const all = epics(agent.store, projectId);
      return page(
        all.map((e) => epicHit(e, agent.session.today())),
        window,
      );
    }
    case "entry":
      throw invalid("entries are found by query; for a timeline call entries(topic)");
    default: {
      const found = topics(agent.store, { projectId, epicId, statuses }, window);
      return { hits: found.items.map((t) => topicHit(t, agent.session.today())), total: found.total };
    }
  }
}

/** Undefined: every status. */
function statusFilter(status: string | undefined): Status[] | undefined {
  switch (word(status)) {
    case undefined:
    case "open":
      return OPEN_STATUSES;
    case "closed":
      return ["done", "dropped"];
    case "all":
      return undefined;
    default:
      return [statusArg(status) as Status];
  }
}

const page = (hits: Hit[], { offset, limit }: Window): Found => ({
  hits: hits.slice(offset, offset + limit),
  total: hits.length,
});

// ---- hits ----

const reportJson = (r: Pick<TopicSummary, "reportTo" | "reported">) => ({
  report_to: r.reportTo?.name ?? null,
  reported: r.reported,
});

/** `full`: in a list by date, where the days count. */
function topicHit(t: TopicSummary, today: IsoDate, full = false): Hit {
  const id = shortId("topic", t.id);
  const open = isOpen(t.status);
  const parent = t.epicId === null ? "" : ` · ${shortId("epic", t.epicId)}`;
  const due = (full ? dueSegment : shortDueSegment)(t.dueOn, today, open);
  return {
    line: `${id} ${t.status}  ${clipLine(t.title, 80)}${parent}${open ? prioritySegment(t.priority) : ""}${due}${topicReport(t)}`,
    json: {
      ...{ id, kind: "topic", status: t.status, priority: t.priority, title: t.title },
      ...{ due: t.dueOn, overdue: isOverdue(t.dueOn, today, open), ...reportJson(t) },
    },
  };
}

function epicHit(e: EpicSummary, today: IsoDate, full = false): Hit {
  const id = shortId("epic", e.id);
  const open = isUnderWay(e);
  const due = (full ? dueSegment : shortDueSegment)(e.dueOn, today, open);
  return {
    line: `${id} epic  ${clipLine(e.title, 80)} (${e.progress.done}/${e.progress.total} done)${due}${epicReport(e)}`,
    json: {
      ...{ id, kind: "epic", title: e.title },
      ...{ due: e.dueOn, overdue: isOverdue(e.dueOn, today, open), ...reportJson(e) },
    },
  };
}

function noteHit(n: Note, files: Attachment[] = []): Hit {
  const id = shortId("note", n.id);
  const answers = n.answersId === null ? null : shortId("question", n.answersId);
  const about = `${answers ? ` · answers ${answers}` : ""}${noteReport(n.reportTo)}`;
  return withFiles(
    {
      line: `${id} note  ${clipLine(n.text, 200)}${about}`,
      json: { id, kind: "note", text: n.text, report_to: n.reportTo?.name ?? null, answers },
    },
    files,
  );
}

function questionHit(q: Question, today: IsoDate): Hit {
  const id = shortId("question", q.id);
  return {
    line: questionLine(q, today),
    json: {
      ...{ id, kind: "question", status: q.status, text: q.text },
      ...{ due: q.expectedOn, overdue: isOverdue(q.expectedOn, today, q.status === "open") },
      owner: shortId(q.owner.level, q.owner.id),
      asked_to: q.askedTo?.name ?? null,
      asked_contact: q.askedTo ? shortId("contact", q.askedTo.id) : null,
      ...{ answer: q.answer, resolved_at: q.resolvedAt },
    },
  };
}

function withFiles({ line, json }: Hit, files: Attachment[]): Hit {
  if (files.length === 0) return { line, json };
  return { line: line + filesSegment(files, 2), json: { ...json, files: filesJson(files) } };
}

// ---- ways to look ----

function notes({ store }: Agent, projectId: number, window: Window): Found {
  const { items, total } = inbox(store, projectId, window);
  const files = filesByOwner(
    store,
    "note",
    items.map((n) => n.id),
  );
  return { hits: items.map((n) => noteHit(n, files(n.id))), total };
}

/** Every word, whatever its case and accents. */
const hasWords = (query: string) => {
  const words = personKey(query).split(" ");
  return (...texts: (string | null)[]) => {
    const text = personKey(texts.map((t) => t ?? "").join(" "));
    return words.every((w) => text.includes(w));
  };
};

const QUESTION_STATUSES = new Map<string | undefined, QuestionStatus[]>([
  [undefined, ["open"]],
  ["open", ["open"]],
  ["answered", ["answered"]],
  ["dropped", ["dropped"]],
  ["closed", ["answered", "dropped"]],
  ["all", []],
]);

function questions(
  { store, session }: Agent,
  projectId: number,
  asked: { status?: string; query?: string; epicId?: number; before?: IsoDate },
  window: Window,
): Found {
  const statuses = QUESTION_STATUSES.get(asked.status);
  if (!statuses) throw invalid("a question's status is open, answered, dropped, closed or all");
  const filter: QuestionFilter = { statuses, epicId: asked.epicId, expectedBefore: asked.before };
  const matches = asked.query === undefined ? () => true : hasWords(asked.query);
  const found = findQuestions(store, projectId, filter).filter((q) => matches(q.text, q.answer));
  return page(
    found.map((q) => questionHit(q, session.today())),
    window,
  );
}

/** Where the agent looks at contacts from. */
function here({ store, session: { focus } }: Agent, projectId: number): Place {
  const ref: RecordRef = focus ? { kind: focus.level, id: focus.id } : { kind: "project", id: projectId };
  return ifThere(() => place(store, ref)) ?? { projectId, epicId: null };
}

function findContacts(agent: Agent, projectId: number, query: string | undefined, window: Window): Found {
  const matches = query === undefined ? () => true : hasWords(query);
  const found = contactsVisible(agent.store, here(agent, projectId)).filter(({ contact: c }) =>
    matches(c.name, c.jobTitle, c.company),
  );
  const hits = found.map(({ contact: c, open }) => ({
    line: contactLine(c, open),
    json: {
      ...{ id: shortId("contact", c.id), kind: "contact", title: c.name },
      ...{ job_title: c.jobTitle, company: c.company, level: levelWord(c.level) },
    },
  }));
  return page(hits, window);
}

/** What is open with someone: questions, then what to report (what is done first), then notes. */
function findWithPerson(agent: Agent, projectId: number, name: string, kind: Kind | undefined, window: Window): Found {
  const { store, session } = agent;
  const today = session.today();
  const id = findPerson(agent, name, here(agent, projectId), "here");
  if (id === null) throw invalid("person must not be empty");
  if (id instanceof UnknownPerson) {
    const near = id.near.length > 0 ? ` · near: ${id.near.join(", ")}` : "";
    return { hits: [], total: 0, note: `no contact "${id.asked}" here${near}` };
  }
  const who = contact(store, id);
  const address = who.addressNote?.trim() ? [`address: ${cutWords(who.addressNote, 300)}`] : [];
  const asked = findQuestions(store, projectId, { statuses: ["open"], contactId: id });
  const targets = reportTargets(store, { projectId, contactId: id });
  const work = [
    ...targets.topics.map((t) => ({ kind: "topic", done: t.status === "done", hit: topicHit(t, today) })),
    ...targets.epics.map((e) => ({ kind: "epic", done: !isUnderWay(e), hit: epicHit(e, today) })),
  ];
  const all = [
    ...asked.map((q) => ({ kind: "question", hit: questionHit(q, today) })),
    ...work.filter((w) => w.done),
    ...work.filter((w) => !w.done),
    ...targets.notes.map((n) => ({ kind: "note", hit: noteHit(n) })),
  ];
  const hits = all.filter((h) => kind === undefined || h.kind === kind).map((h) => h.hit);
  return { ...page(hits, window), head: [contactLine(who), ...address] };
}

/** Open topics and epics due before a day, by date, an epic before the topics of the same day. */
function dueRecords(
  { store, session }: Agent,
  projectId: number,
  { before, open, onlyTopics, epicId }: { before: IsoDate; open: Status[]; onlyTopics: boolean; epicId?: number },
  { offset, limit }: Window,
): Found {
  const today = session.today();
  const isDue = (e: EpicSummary) => isUnderWay(e) && e.dueOn !== null && e.dueOn < before;
  const dueEpics = onlyTopics ? [] : epics(store, projectId).filter(isDue);
  // A topic is at most this many places further once the epics are in: those before are not read.
  const skip = Math.max(0, offset - dueEpics.length);
  const filter = { projectId, epicId, statuses: open, dueBefore: before };
  const found =
    open.length > 0 ? topics(store, filter, { offset: skip, limit: limit + dueEpics.length }) : { items: [], total: 0 };
  const merged = [
    ...dueEpics.map((e) => ({ on: e.dueOn ?? "", hit: epicHit(e, today, true) })),
    ...found.items.map((t) => ({ on: t.dueOn ?? "", hit: topicHit(t, today, true) })),
  ].sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
  return {
    hits: merged.slice(offset - skip, offset - skip + limit).map((m) => m.hit),
    total: found.total + dueEpics.length,
  };
}

export const withoutMarks = (snippet: string) => snippet.replaceAll(SNIPPET_OPEN, "").replaceAll(SNIPPET_CLOSE, "");

/** Lower-case words of three letters or more. */
const titleWords = (text: string) =>
  text
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => length(w) >= 3)
    .map((w) => w.toLowerCase());

const SEARCHED = ["topic", "entry", "note"] as const;

/** Epics by the words of their title, then the full-text search: one list, one cursor. */
function matching(
  { store, session }: Agent,
  projectId: number,
  { query, kind, epicId, statuses }: { query: string; kind?: Kind; epicId?: number; statuses?: Status[] },
  { offset, limit }: Window,
): Found {
  const today = session.today();
  const words = titleWords(query);
  const isMatch = (e: EpicSummary) => {
    const own = titleWords(e.title);
    return words.length > 0 && words.every((w) => own.some((x) => x.startsWith(w)));
  };
  const withEpics = (kind === undefined || kind === "epic") && epicId === undefined;
  const found = withEpics ? epics(store, projectId).filter(isMatch) : [];
  const hits = found.slice(offset, offset + limit).map((e) => epicHit(e, today));
  if (kind === "epic") return { hits, total: found.length };

  const kinds: SearchKind[] = SEARCHED.filter((k) => kind === undefined || k === kind);
  const room = limit - hits.length;
  const texts = search(
    store,
    { text: query, projectId, kinds, statuses, epicId },
    { offset: Math.max(0, offset - found.length), limit: Math.max(1, room) },
  );
  const items = texts.items.slice(0, room);
  const files = (of: "note" | "entry") =>
    filesByOwner(
      store,
      of,
      items.flatMap(({ record }) => (record.kind === of ? [record.id] : [])),
    );
  const filesOn = { note: files("note"), entry: files("entry") };
  for (const { record, snippet } of items) {
    const text = clipLine(withoutMarks(snippet), 150);
    const { id } = record;
    if (record.kind === "topic") {
      const t = topic(store, id);
      const name = shortId("topic", id);
      hits.push({
        line: `${name} ${t.status}  ${clipLine(t.title, 60)} - ${text}`,
        json: {
          ...{ id: name, kind: "topic", status: t.status, priority: t.priority, title: t.title, text },
          ...{ due: t.dueOn, overdue: isOverdue(t.dueOn, today, isOpen(t.status)), ...reportedJson(t.report) },
        },
      });
    } else if (record.kind === "entry") {
      const e = entry(store, id);
      const hit = { line: `${entryId(e)} ${e.kind}  ${text}`, json: { id: entryId(e), kind: "entry", text } };
      hits.push(withFiles(hit, filesOn.entry(id)));
    } else if (record.kind === "note") {
      const name = shortId("note", id);
      hits.push(withFiles({ line: `${name} note  ${text}`, json: { id: name, kind: "note", text } }, filesOn.note(id)));
    }
  }
  return { hits, total: found.length + texts.total };
}

const reportedJson = ({ to, at }: Report) => ({ report_to: to?.name ?? null, reported_at: at });
