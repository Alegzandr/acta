/** `brief`: where a topic, an epic or a project stands, in at most 1,200 characters (ADR 0005). */
import type { ProjectLink } from "../../shared/project-links.ts";
import { INBOX_DAYS } from "../attention.ts";
import { dueState } from "../date.ts";
import { notFound } from "../error.ts";
import { isOpen, type Level, type Owner, type Page, STATUSES, shortId, type TopicSummary } from "../model.ts";
import { counts } from "../store/kb.ts";
import { inbox } from "../store/notes.ts";
import { overviewLists, topicIdleDays } from "../store/overview.ts";
import { lateAnswers, openQuestionsByTopic, type Scope } from "../store/questions.ts";
import { epic, epics, project, projects, topic, topics } from "../store/records.ts";
import { entries } from "../store/timeline.ts";
import { unprocessedTranscripts } from "../store/transcripts.ts";
import { length } from "../text.ts";
import { type Agent, isFocus, projectOf, scopeArg } from "./agent.ts";
import type { Args } from "./args.ts";
import { ATTENTION, attentionLine, dueSegment, shortDueSegment } from "./due.ts";
import { filesByOwner, filesOf, filesSegment } from "./files.ts";
import { isUnderWay, openQuestions, questionBrief, questionCount, reportHeader, topicReport } from "./people.ts";
import { BUDGET, clip, clipLine, FENCE_COST, fenced, fitting, oneLine, plural, shortDate, Text } from "./render.ts";
import { setFocus } from "./session.ts";
import { entryLine, prioritySegment } from "./timeline.ts";

export const OPEN_STATUSES = STATUSES.filter(isOpen);

export function brief(agent: Agent, args: Args["brief"]): string {
  const body = renderBrief(agent, briefTarget(agent, args), BUDGET.brief - FENCE_COST);
  return fenced({ body }, BUDGET.brief);
}

/** What a brief is about, made the focus when asked. */
export function briefTarget(agent: Agent, { id, focus }: Args["brief"]): Owner {
  projectOf(agent);
  const owner = scopeArg(agent, id);
  if (id !== undefined && focus) setFocus(agent.store, agent.session, owner);
  return owner;
}

/** Without its fence: the session briefing has one of its own. */
export function renderBrief(agent: Agent, owner: Owner, max: number): string {
  const out = new Text(max);
  const render: Record<Level, typeof briefTopic> = { topic: briefTopic, epic: briefEpic, project: briefProject };
  render[owner.level](agent, owner, out);
  return out.finish();
}

const focusMark = (agent: Agent, owner: Owner) => (isFocus(agent, owner) ? " · focus" : "");

function countsLine({ store }: Agent, owner: Owner, projectId: number): string {
  const { documents, memories } = counts(store, owner);
  const waiting = inbox(store, projectId, { limit: 1 }).total;
  const knowledge = `${plural(documents, "document")}, ${plural(memories, "memory", "memories")}`;
  return `knowledge in scope: ${knowledge} · inbox ${waiting}`;
}

/** `Transcripts to process: R-3, R-4 (transcript tool)`, or null. */
function transcriptsLine({ store }: Agent, owner: Owner): string | null {
  const ids = unprocessedTranscripts(store, owner).map(({ id }) => shortId("transcript", id));
  if (ids.length === 0) return null;
  const more = ids.length > 4 ? ` +${ids.length - 4}` : "";
  return `Transcripts to process: ${ids.slice(0, 4).join(", ")}${more} (transcript tool)`;
}

function briefTopic(agent: Agent, owner: Owner, out: Text): void {
  const { store, session } = agent;
  const t = topic(store, owner.id);
  const today = session.today();
  const parent = t.epicId === null ? undefined : epics(store, t.projectId).find((e) => e.id === t.epicId);
  const idle = topicIdleDays(store, t.id, today);
  const about = [
    `${shortId("topic", t.id)} ${clipLine(t.title, 80)} · ${t.status}`,
    prioritySegment(t.priority),
    dueSegment(t.dueOn, today, isOpen(t.status)),
    // Its state may be out of date.
    idle === null ? "" : ` · no activity ${idle}d`,
    reportHeader(store, t.report.to, t.report.at !== null),
    parent
      ? ` · ${shortId("epic", parent.id)} ${clipLine(parent.title, 40)} (${parent.progress.done}/${parent.progress.total} done)`
      : "",
    filesSegment(filesOf(store, "topic", t.id), 1),
    focusMark(agent, owner),
  ];
  out.clipped(about.join(""));

  // The counts always show. When room is short, entries go first, then the
  // questions from the last; how many there are stays.
  const last = countsLine(agent, owner, t.projectId);
  const reserve = length(last) + 20;
  const open = openQuestions(store, owner);
  const count = questionCount(open, today);
  const questions = open.slice(0, 3).map((q) => questionBrief(q, today));
  const questionRoom = [count ?? "", ...questions].reduce((sum, line) => sum + (line ? length(line) + 1 : 0), 0);
  const transcripts = transcriptsLine(agent, owner);
  const state = t.state.trim()
    ? `State (${t.stateUpdatedAt === null ? "" : shortDate(t.stateUpdatedAt)}, ${t.stateUpdatedBy ?? ""}): ${oneLine(t.state)}`
    : "State: none yet. Set one with log(..., state=...).";
  const room = out.left - (reserve + questionRoom + 2 * 60 + length(transcripts ?? ""));
  out.line(clip(state, Math.max(160, room)));
  if (transcripts) out.line(transcripts);
  if (count) out.line(count);
  for (const line of questions) {
    if (out.left < reserve + length(line)) break;
    out.line(line);
  }

  const page = entries(store, t.id, {}, { limit: 3 });
  const files = filesByOwner(
    store,
    "entry",
    page.items.map((e) => e.id),
  );
  for (const e of page.items) {
    const left = out.left - reserve;
    if (left < 40) break;
    const segment = filesSegment(files(e.id), 1);
    out.line(entryLine(e, Math.max(40, Math.min(left, 130) - length(segment))) + segment);
  }
  out.clipped(`${plural(page.total, "entry", "entries")} · ${last}`);
}

/**
 * The `Attention:` line (data.md request 17), from the lists of the Overview so
 * that both say the same: blocked, overdue, late answers, idle; for a project
 * also its overdue epics, and an inbox that waits for too long.
 */
function attention({ store, session }: Agent, scope: Scope): string | null {
  const today = session.today();
  const [blocked = [], overdue = [], idle = [], waiting = []] = overviewLists(
    store,
    scope,
    ["blocked", "overdue", "idle", "inbox"],
    today,
  );
  const topicId = ({ record }: (typeof blocked)[number]) => shortId("topic", record.id);
  const late = overdue.map((item) => ({ id: topicId(item), days: item.days ?? 0 }));
  let last: string | null = null;
  if (scope.level === "project") {
    for (const e of epics(store, scope.id)) {
      const due = dueState(e.dueOn, today, isUnderWay(e));
      if (due.state === "overdue") late.push({ id: shortId("epic", e.id), days: due.days });
    }
    late.sort((a, b) => b.days - a.days);
    const oldest = waiting[0]?.days ?? 0;
    if (oldest >= INBOX_DAYS) last = `inbox ${waiting.length}, oldest ${oldest}d`;
  }
  const answers = lateAnswers(store, scope, today).map((q) => `${shortId("question", q.questionId)} ${q.days}d`);
  return attentionLine(
    [
      ["blocked", blocked.map(topicId)],
      ["overdue", late.map(({ id, days }) => `${id} ${days}d`)],
      ["answers late", answers],
      ["idle", idle.map((item) => `${topicId(item)} ${item.days ?? 0}d`)],
    ],
    last,
    ATTENTION[scope.level],
  );
}

function briefEpic(agent: Agent, owner: Owner, out: Text): void {
  const { store, session } = agent;
  const e = epic(store, owner.id);
  const summary = epics(store, e.projectId).find(({ id }) => id === e.id);
  if (!summary) throw notFound(shortId("epic", e.id));
  const today = session.today();
  const about = [
    `${shortId("epic", e.id)} ${clipLine(e.title, 80)} · ${summary.progress.done}/${summary.progress.total} done`,
    dueSegment(e.dueOn, today, isUnderWay(summary)),
    reportHeader(store, e.report.to, summary.reported),
    filesSegment(filesOf(store, "epic", e.id), 1),
    focusMark(agent, owner),
  ];
  out.clipped(about.join(""));
  const needs = attention(agent, { level: "epic", id: e.id });
  if (needs) out.line(needs);
  const transcripts = transcriptsLine(agent, owner);
  if (transcripts) out.line(transcripts);
  if (e.state.trim()) out.line(`State: ${clipLine(e.state, 400)}`);
  const open = openQuestions(store, owner);
  const count = questionCount(open, today);
  if (count) out.line(count);
  for (const q of open.slice(0, 2)) {
    if (out.left < 300) break;
    out.line(questionBrief(q, today));
  }

  const last = countsLine(agent, owner, e.projectId);
  const asked = new Map(openQuestionsByTopic(store, e.projectId, today).map((q) => [q.topicId, q.open]));
  const page = topics(store, { epicId: e.id }, { limit: 50 });
  const lines = page.items.map((t) => {
    const n = asked.get(t.id);
    const line = `${shortId("topic", t.id)} ${t.status}  ${clipLine(t.title, 80)}`;
    return `${line}${isOpen(t.status) ? prioritySegment(t.priority) : ""}${shortDueSegment(t.dueOn, today, isOpen(t.status))}${n ? ` · ${n}q` : ""}${topicReport(t)}`;
  });
  const shown = fitting(lines, out.left - 40 - length(last));
  for (const line of lines.slice(0, shown)) out.line(line);
  if (page.total > shown) out.line(`+${page.total - shown} more topics: find(epic="${shortId("epic", e.id)}")`);
  out.clipped(last);
}

export const looseTopics = (agent: Agent, projectId: number, limit: number): Page<TopicSummary> =>
  topics(agent.store, { projectId, epicId: null, statuses: OPEN_STATUSES }, { limit });

/** Of a brief of 1,200. */
const LINKS_CHARS = 400;

/** Whole addresses only: one cut in the middle would lead elsewhere. */
function linksLine(links: ProjectLink[], max: number): string {
  const shown: string[] = [];
  let used = 0;
  for (const { name, url } of links) {
    const said = `${name} ${url}`;
    if (used + length(said) + 3 > max) continue;
    used += length(said) + 3;
    shown.push(said);
  }
  if (shown.length === 0) return `links: ${links.length} on its page in Acta`;
  const more = links.length - shown.length;
  return `links: ${[...shown, ...(more > 0 ? [`+${more} more on its page in Acta`] : [])].join(" · ")}`;
}

function briefProject(agent: Agent, owner: Owner, out: Text): void {
  const { store, session } = agent;
  const { id, links } = project(store, owner.id);
  const p = projects(store).find((found) => found.id === id);
  if (!p) throw notFound(shortId("project", id));
  const today = session.today();
  out.clipped(
    `${shortId("project", id)} ${clipLine(p.title, 60)} · ${p.progress.done}/${p.progress.total} topics done${dueSegment(p.dueOn, today, isUnderWay(p))} · inbox ${p.inbox} · knowledge ${p.knowledge}`,
  );
  // Before the lists: those are what gives way when room is short.
  const needs = attention(agent, { level: "project", id });
  if (needs) out.line(needs);
  const transcripts = transcriptsLine(agent, owner);
  if (transcripts) out.line(transcripts);
  const all = epics(store, id);
  const loose = looseTopics(agent, id, 20);
  const lines = [
    ...all.map((e) => {
      const title = `${shortId("epic", e.id)} ${clipLine(e.title, 60)} (${e.progress.done}/${e.progress.total} done)`;
      return title + shortDueSegment(e.dueOn, today, isUnderWay(e));
    }),
    ...loose.items.map((t) => {
      const title = `${shortId("topic", t.id)} ${t.status}  ${clipLine(t.title, 60)}`;
      return title + prioritySegment(t.priority) + shortDueSegment(t.dueOn, today, isOpen(t.status));
    }),
  ];
  if (links.length > 0) {
    // What the lists leave, or a quarter: a session starts on the work, not on addresses.
    const spare = out.left - 200 - lines.reduce((sum, line) => sum + length(line) + 1, 0);
    out.line(linksLine(links, Math.min(LINKS_CHARS, Math.max(spare, Math.floor(out.left / 4)))));
  }
  const shown = fitting(lines, out.left - 120);
  for (const line of lines.slice(0, shown)) out.line(line);
  const more = all.length + loose.total - shown;
  if (more > 0) out.line(`+${more} more: find()`);
  if (!session.focus) out.line('No focus topic: brief(id="T-n", focus=true) sets one.');
}
