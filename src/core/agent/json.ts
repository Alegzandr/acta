/**
 * `--json` of the commands (ADR 0005, section 4): the same reads and writes as
 * the tools, for scripts. Stored text is whole here and has no fence, so the
 * reading commands are refused to Claude Code, which has the text forms. Times
 * are milliseconds since 1970, dates `YYYY-MM-DD`.
 */
import type { IsoDate } from "../date.ts";
import { notFound } from "../error.ts";
import {
  type Entry,
  type EpicSummary,
  isOpen,
  type KbEntry,
  ownerId,
  type Report,
  shortId,
  type TopicSummary,
} from "../model.ts";
import { counts, entry as kbEntry, scope, search } from "../store/kb.ts";
import { inbox, note } from "../store/notes.ts";
import { topicIdleDays } from "../store/overview.ts";
import { question } from "../store/questions.ts";
import { epic, epics, project, projects, topic, topics } from "../store/records.ts";
import type { Store } from "../store/store.ts";
import { entries, entry } from "../store/timeline.ts";
import { unprocessedTranscripts } from "../store/transcripts.ts";
import { type Agent, entryId, idOf, isFocus, projectOf, scopeArg } from "./agent.ts";
import type { Args } from "./args.ts";
import { briefTarget, looseTopics } from "./brief.ts";
import { createItems } from "./create.ts";
import { isOverdue } from "./due.ts";
import { filesByOwner, filesJson } from "./files.ts";
import { withoutMarks } from "./find.ts";
import { type Flag, marker } from "./git-flags.ts";
import { writeKb } from "./kb-write.ts";
import { flagsOf, kbArg, kbKind, linesArg, sectionArg } from "./knowledge.ts";
import { isUnderWay, openQuestions } from "./people.ts";
import { kbPlace, withPresence } from "./place.ts";
import { checkLength, LIMIT, linesOf } from "./render.ts";
import { parseOwner } from "./session.ts";
import { entriesPage, findEntry, logEntry } from "./timeline.ts";

type Json = Record<string, unknown>;

/** Topics listed in a brief. */
const TOPICS = 50;

const reportJson = (report: Report) => ({ report_to: report.to?.name ?? null, reported_at: report.at });

// ---- brief ----

export function briefJson(agent: Agent, args: Args["brief"]): string {
  const { store, session } = agent;
  const owner = briefTarget(agent, args);
  const today = session.today();
  const due = (on: IsoDate | null, open: boolean) => ({ due: on, overdue: isOverdue(on, today, open) });
  const topicItem = (t: TopicSummary) => ({
    ...{ id: shortId("topic", t.id), title: t.title, status: t.status, priority: t.priority },
    ...due(t.dueOn, isOpen(t.status)),
  });
  const epicItem = (e: EpicSummary) => ({
    ...{ id: shortId("epic", e.id), title: e.title, ...e.progress },
    ...due(e.dueOn, isUnderWay(e)),
  });

  const about = (): Json => {
    if (owner.level === "topic") {
      const t = topic(store, owner.id);
      const latest = entries(store, t.id, {}, { limit: 3 });
      return {
        ...{ kind: "topic", title: t.title, description: t.description, status: t.status },
        priority: t.priority,
        epic: t.epicId === null ? null : shortId("epic", t.epicId),
        ...{ state: t.state, state_updated_at: t.stateUpdatedAt, state_updated_by: t.stateUpdatedBy },
        idle_days: topicIdleDays(store, t.id, today),
        entries: { total: latest.total, latest: entriesJsonOf(store, latest.items) },
        ...due(t.dueOn, isOpen(t.status)),
        ...reportJson(t.report),
      };
    }
    if (owner.level === "epic") {
      const e = epic(store, owner.id);
      const summary = epics(store, e.projectId).find(({ id }) => id === e.id);
      if (!summary) throw notFound(ownerId(owner));
      const own = topics(store, { epicId: e.id }, { limit: TOPICS });
      return {
        ...{ kind: "epic", title: e.title, description: e.description, state: e.state, ...summary.progress },
        topics: { total: own.total, items: own.items.map(topicItem) },
        ...due(e.dueOn, isUnderWay(summary)),
        ...reportJson(e.report),
      };
    }
    const p = projects(store).find(({ id }) => id === owner.id);
    if (!p) throw notFound(ownerId(owner));
    const { description, links } = project(store, p.id);
    const loose = looseTopics(agent, p.id, TOPICS);
    return {
      ...{ kind: "project", title: p.title, description, ...p.progress },
      ...(links.length > 0 && { links }),
      epics: epics(store, p.id).map(epicItem),
      // Open, in no epic.
      topics: { total: loose.total, items: loose.items.map(topicItem) },
      ...due(p.dueOn, isUnderWay(p)),
    };
  };
  const { documents, memories } = counts(store, owner);
  return JSON.stringify({
    ...about(),
    id: ownerId(owner),
    focus: isFocus(agent, owner),
    questions: openQuestions(store, owner).map((q) => ({
      ...{ id: shortId("question", q.id), text: q.text, asked_to: q.askedTo?.name ?? null },
      ...due(q.expectedOn, true),
    })),
    knowledge: { documents, memories },
    inbox: inbox(store, projectOf(agent), { limit: 1 }).total,
    transcripts_to_process: unprocessedTranscripts(store, owner).map(({ id }) => shortId("transcript", id)),
  });
}

// ---- entries ----

function entriesJsonOf(store: Store, items: Entry[]): Json[] {
  const files = filesByOwner(
    store,
    "entry",
    items.map((e) => e.id),
  );
  return items.map((e) => ({
    ...{ id: entryId(e), type: e.kind, author: e.author, created_at: e.createdAt, text: e.text },
    files: filesJson(files(e.id)),
  }));
}

export function entriesJson(agent: Agent, args: Args["entries"]): string {
  projectOf(agent);
  if (args.id !== undefined) return JSON.stringify(entriesJsonOf(agent.store, [findEntry(agent, args.id)])[0]);
  const { topicId, page } = entriesPage(agent, args);
  const more = page.total > page.items.length;
  return JSON.stringify({
    topic: shortId("topic", topicId),
    entries: entriesJsonOf(agent.store, page.items),
    next_before: more ? (page.items.at(-1)?.seq ?? null) : null,
  });
}

// ---- writes ----

export function logJson(agent: Agent, args: Args["log"]): string {
  const { id, ack } = logEntry(agent, args);
  return JSON.stringify({ id, message: ack });
}

export function createJson(agent: Agent, args: Args["create"]): string {
  const { created, dismissed, ack } = createItems(agent, args);
  return JSON.stringify({ created, dismissed, message: ack });
}

/** With the revision that the next edit passes. */
export async function writeKbJson(agent: Agent, args: Args["kbWrite"]): Promise<string> {
  const message = await writeKb(agent, args);
  // A write ends by recording what it left, the newest first.
  const [last] = agent.session.touched;
  return JSON.stringify({ id: last ? shortId("kb", last.id) : null, rev: last?.rev ?? null, message });
}

/** After an update: the date, and for the user alone who is concerned and the text. */
export function recordJson({ store, session }: Agent, text: string): string {
  const today = session.today();
  const id = text.trim();
  const isUser = session.author === "human";
  const said: Json = { id: id.toUpperCase() };
  const questionId = idOf("question", id);
  if (questionId !== null) {
    const q = question(store, questionId);
    const decision = q.decisionEntryId === null ? null : entry(store, q.decisionEntryId);
    return JSON.stringify({
      ...{ id: shortId("question", q.id), owner: ownerId(q.owner), status: q.status },
      ...{ due: q.expectedOn, overdue: isOverdue(q.expectedOn, today, q.status === "open") },
      ...{ resolved_at: q.resolvedAt, decision: decision && entryId(decision) },
      ...(isUser && {
        text: q.text,
        asked_to: q.askedTo?.name ?? null,
        asked_contact: q.askedTo ? shortId("contact", q.askedTo.id) : null,
        answer: q.answer,
      }),
    });
  }
  const noteId = idOf("note", id);
  if (noteId !== null) {
    return JSON.stringify({ ...said, ...(isUser && { report_to: note(store, noteId).reportTo?.name ?? null }) });
  }
  const owner = parseOwner(id);
  if (!owner) return JSON.stringify(said);
  const due = (on: IsoDate | null, open: boolean) => ({ due: on, overdue: isOverdue(on, today, open) });
  if (owner.level === "project") {
    const p = project(store, owner.id);
    const summary = projects(store).find((s) => s.id === p.id);
    return JSON.stringify({ ...said, ...due(p.dueOn, !summary || isUnderWay(summary)) });
  }
  const isTopic = owner.level === "topic";
  const record = (isTopic ? topic : epic)(store, owner.id);
  const summary = epics(store, record.projectId).find((s) => s.id === owner.id);
  const open = isTopic ? isOpen(topic(store, owner.id).status) : !summary || isUnderWay(summary);
  const { to, at } = record.report;
  return JSON.stringify({
    ...said,
    ...(isTopic && { priority: topic(store, owner.id).priority }),
    ...due(record.dueOn, open),
    reported_at: at,
    ...(isUser && { report_to: to?.name ?? null, report_contact: to ? shortId("contact", to.id) : null }),
  });
}

// ---- knowledge ----

const kbItem = (e: KbEntry, flags: Flag[] = []) => ({
  ...{ id: shortId("kb", e.id), kind: e.kind, owner: ownerId(e.owner), title: e.title, summary: e.summary },
  // A branch memory holds on that branch only.
  ...{ rev: e.rev, branch: e.contextBranch, status: e.state, updated_at: e.updatedAt, verified_at: e.verifiedAt },
  flags: flags.map((flag) => marker(flag).slice(1)),
});

export async function kbJson(agent: Agent, args: Args["kb"]): Promise<string> {
  projectOf(agent);
  const { store } = agent;
  const owner = scopeArg(agent, args.id);
  const kind = args.kind === undefined ? undefined : kbKind(args.kind);
  const offset = Math.max(0, args.cursor ?? 0);
  const query = args.query?.trim();
  if (query) checkLength("query", query, LIMIT.query);
  const { items, total }: { items: { id: number; snippet?: string }[]; total: number } = query
    ? search(store, owner, query, { kind }, { offset, limit: 5 })
    : scope(store, owner, { kind, place: await kbPlace(agent) }, { offset, limit: 10 });
  const flags = await flagsOf(
    agent,
    items.map((k) => k.id),
  );
  const found = items.map(({ id, snippet }) => ({
    ...kbItem(kbEntry(store, id), flags.get(id)),
    ...(snippet !== undefined && { excerpt: withoutMarks(snippet) }),
  }));
  const end = offset + found.length;
  return JSON.stringify({ scope: ownerId(owner), entries: found, total, next_cursor: end < total ? end : null });
}

/** Not in the quality log, which measures what the agent relies on. */
export async function readKbJson(agent: Agent, args: Args["kbRead"]): Promise<string> {
  projectOf(agent);
  const e = kbArg(agent, args.id);
  const flags = await flagsOf(agent, [e.id]);
  const lines = linesOf(e.body);
  let { body } = e;
  if (args.section !== undefined) {
    const { start, end } = sectionArg(e, args.section.trim());
    body = lines.slice(start, end).join("\n");
  } else if (args.lines !== undefined) {
    const [from, to] = linesArg(shortId("kb", e.id), args.lines, lines.length);
    body = lines.slice(from - 1, to).join("\n");
  }
  return JSON.stringify({
    ...kbItem(e, flags.get(e.id)),
    verified_by: e.verifiedBy,
    superseded_by: e.supersededBy === null ? null : shortId("kb", e.supersededBy),
    body,
  });
}

// ---- sessions ----

export function sessionsJson(store: Store, now = Date.now()): string {
  const sessions = withPresence(store, (presence) => presence.live(now)).map((s) => ({
    ...{ project: shortId("project", s.projectId), focus: s.focus, state: s.state },
    ...{ started_at: s.startedAt, activity_at: s.activityAt, tool: s.tool, activity: s.activity },
    ...{ in_acta: s.launch !== null, instance: s.instance },
  }));
  return JSON.stringify({ sessions });
}
