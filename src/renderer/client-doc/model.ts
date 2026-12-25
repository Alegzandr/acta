/**
 * What goes to the client, and the document it makes (ADR 0024). A topic that
 * is not ticked takes away all that speaks of it: its decisions, questions,
 * dates and counts. The texts an agent writes for the work, states and tasks,
 * go only when ticked, each time.
 */
import { type IsoDate, midnight } from "../../core/date.ts";
import { isOpen, type Status, shortId } from "../../core/model.ts";
import type { DocSource, DocTopic } from "../../core/store/client-doc.ts";
import type { Block, ClientDoc, Run } from "../../shared/client-doc.ts";
import type { Key, Translate } from "../../shared/i18n/index.ts";
import { dateText } from "../../shared/i18n/time.ts";
import type { Language } from "../../shared/preferences.ts";
import type { PickRow } from "../design/index.ts";
import { type Texts, textOf } from "./blocks.ts";
import { cleanBlocks, cleanRuns } from "./refs.ts";

/** The whole project, or its last 7 days. */
export type Span = "all" | "week";
export type Ticked = ReadonlySet<string>;

const TODO = "todo";
const topicKey = (id: number) => shortId("topic", id);
const stateKey = (id: number) => `state-${id}`;
const taskKey = (id: number, nth: number) => `task-${id}-${nth}`;
const decisionKey = (id: number) => shortId("entry", id);
const questionKey = (id: number) => shortId("question", id);

/** A draft is not said yet, and what was dropped is rarely worth a line. */
const isSaid = ({ status }: DocTopic) => status !== "draft" && status !== "dropped";

/** What the last export left out stays out. States and tasks wait for a tick. */
export function preticked(source: DocSource): Ticked {
  const ids = [
    ...source.topics.filter(isSaid).map(({ id }) => topicKey(id)),
    ...source.decisions.map(({ id }) => decisionKey(id)),
    ...source.questions.map(({ id }) => questionKey(id)),
  ];
  return new Set([...ids, TODO]).difference(new Set(source.left));
}

/**
 * What the next export leaves out: what the person unticked, not a draft that
 * was never ticked. What is not there this time (answered, in the trash) may be
 * the next, and stays left out.
 */
export function leftOut(source: DocSource, ticked: Ticked): string[] {
  const before = new Set(source.left);
  const usual = preticked({ ...source, left: [] });
  const all = [
    ...source.topics.map(({ id }) => topicKey(id)),
    ...source.decisions.map(({ id }) => decisionKey(id)),
    ...source.questions.map(({ id }) => questionKey(id)),
    TODO,
  ];
  const away = before.difference(new Set(all));
  return [...all.filter((id) => !ticked.has(id) && (usual.has(id) || before.has(id))), ...away];
}

interface Task {
  key: string;
  runs: Run[];
}

/** What can go, given the topics that do. */
function offered(source: DocSource, span: Span, ticked: Ticked, texts: Texts) {
  const all = span === "all";
  const recent = all ? source.decisions : source.decisions.filter(({ thisWeek }) => thisWeek);
  const spoken = new Set<number | null>([...recent, ...source.questions].map(({ topicId }) => topicId));
  const topics = source.topics.filter(
    ({ id, status, doneThisWeek }) => all || isOpen(status) || doneThisWeek || spoken.has(id),
  );
  const gone = topics.filter(({ id }) => ticked.has(topicKey(id)));
  const going = new Map(gone.map((topic) => [topic.id, topic]));
  const tasks = new Map<number, Task[]>();
  for (const { id, status, state, description } of gone) {
    if (!isOpen(status)) continue;
    const found = [...texts.tasks(state), ...texts.tasks(description)];
    if (found.length > 0) {
      tasks.set(
        id,
        found.map((runs, nth) => ({ key: taskKey(id, nth), runs })),
      );
    }
  }
  return {
    ...{ topics, gone, going, tasks },
    states: gone.filter(({ state }) => state.trim() !== ""),
    decisions: recent.filter(({ topicId }) => going.has(topicId)),
    questions: source.questions.filter(({ topicId }) => topicId === null || going.has(topicId)),
  };
}

const SECTIONS = ["topics", "states", "decisions", "questions", "tasks"] as const;
type Section = (typeof SECTIONS)[number];
const sectionId = (section: Section) => `all-${section}`;

function lists(
  source: DocSource,
  span: Span,
  ticked: Ticked,
  texts: Texts,
): Record<Section, Omit<PickRow, "checked">[]> {
  const { topics, states, decisions, questions, tasks } = offered(source, span, ticked, texts);
  const row = (id: string, title: string) => ({ id, title, inEpic: true });
  return {
    topics: topics.map(({ id, title, status }) => ({ ...row(topicKey(id), title), status })),
    states: states.map(({ id, title }) => row(stateKey(id), title)),
    decisions: decisions.map(({ id, text }) => row(decisionKey(id), firstWords(texts.blocks(text)))),
    questions: questions.map(({ id, text }) => row(questionKey(id), text)),
    tasks: [...tasks.values()].flat().map(({ key, runs }) => row(key, textOf(runs))),
  };
}

/** What a text starts with: after the question it answers, when it quotes one. */
function firstWords(blocks: Block[]): string {
  const said = blocks.filter((block) => block.kind === "text" || block.kind === "item");
  const first = said.find(({ quote }) => !quote) ?? said[0];
  return first ? textOf(first.runs) : "";
}

export function pickRows(source: DocSource, span: Span, ticked: Ticked, texts: Texts, t: Translate): PickRow[] {
  const all = lists(source, span, ticked, texts);
  const section = (name: Section): PickRow[] => {
    const rows = all[name].map((row) => ({ ...row, checked: ticked.has(row.id) }));
    if (rows.length === 0) return [];
    const n = rows.filter(({ checked }) => checked).length;
    const checked = n === rows.length ? true : n > 0 ? "mixed" : false;
    return [{ id: sectionId(name), title: t(`client.pick.${name}`), checked }, ...rows];
  };
  return [
    ...(["topics", "decisions", "questions"] as const).flatMap(section),
    ...(source.topics.length > 0 ? [{ id: TODO, title: t("client.todo"), checked: ticked.has(TODO) }] : []),
    ...(["states", "tasks"] as const).flatMap(section),
  ];
}

/** A row flips; the head of a list takes all of it, or none when it had it all. */
export function toggled(source: DocSource, span: Span, ticked: Ticked, texts: Texts, id: string): Ticked {
  const section = SECTIONS.find((name) => id === sectionId(name));
  const ids = section ? lists(source, span, ticked, texts)[section].map((row) => row.id) : [id];
  const next = new Set(ticked);
  const on = ids.every((one) => ticked.has(one));
  for (const one of ids) {
    if (on) next.delete(one);
    else next.add(one);
  }
  return next;
}

// ---- the document ----

const plain = (text: string): Run[] => [{ text }];
const strong = (text: string): Run[] => [{ text, bold: true }];
const text = (runs: Run[], quiet?: boolean): Block => ({ kind: "text", runs, ...(quiet && { quiet }) });
const heading = (level: 2 | 3, title: string): Block => ({ kind: "heading", level, runs: plain(title) });

/** A table of `[head, share of the page, cell]`, without the columns that no row fills. */
function table<Row>(rows: Row[], columns: [string, number, (row: Row) => Block[]][]): Block[] {
  if (rows.length === 0) return [];
  const cells = columns.map(([, , cell]) => rows.map(cell));
  const kept = columns.flatMap((column, i) => (cells[i]?.some((cell) => cell.length > 0) ? [{ column, i }] : []));
  return [
    {
      kind: "table",
      head: kept.map(({ column: [name] }) => plain(name)),
      widths: kept.map(({ column: [, share] }) => share),
      rows: rows.map((_, at) => kept.map(({ i }) => cells[i]?.[at] ?? [])),
    },
  ];
}

const COUNTS: Record<Status, Key> = {
  draft: "client.count.draft",
  planned: "client.count.planned",
  active: "client.count.active",
  blocked: "client.count.blocked",
  done: "client.count.done",
  dropped: "client.count.dropped",
};
/** What is done first, then what is under way: the order one tells a week in. */
const TOLD: readonly Status[] = ["done", "active", "blocked", "planned", "draft", "dropped"];

interface Making {
  source: DocSource;
  span: Span;
  ticked: Ticked;
  texts: Texts;
  t: Translate;
  language: Language;
}

/** Null when nothing is ticked that a client could read. */
export function makeDoc({ source, span, ticked, texts, t, language }: Making): ClientDoc | null {
  const { gone, going, tasks, ...rest } = offered(source, span, ticked, texts);
  const decisions = rest.decisions.filter(({ id }) => ticked.has(decisionKey(id)));
  const questions = rest.questions.filter(({ id }) => ticked.has(questionKey(id)));
  if (gone.length === 0 && questions.length === 0) return null;

  const day = (date: IsoDate) => dateText(language, new Date(midnight(date)));
  const due = ({ dueOn }: DocTopic): Block[] => (dueOn === null ? [] : [text(plain(day(dueOn)))]);
  const status = (topic: DocTopic): Block[] => [text(plain(t(`status.${topic.status}`)))];
  const topicCell = ({ id, title, state }: DocTopic): Block[] => [
    text(strong(title)),
    ...(ticked.has(stateKey(id)) ? texts.blocks(state) : []),
  ];
  const columns = {
    topic: [t("client.col.topic"), 62, topicCell] as [string, number, typeof topicCell],
    status: [t("client.col.status"), 18, status] as [string, number, typeof status],
    due: [t("client.col.due"), 20, due] as [string, number, typeof due],
  };

  const topicTable = (rows: DocTopic[]) => table(rows, [columns.topic, columns.status, columns.due]);

  const { name, jobTitle } = source.author;
  const { from, to } = source.week;
  const week = span === "week";
  const counts = TOLD.map((one) => ({ one, n: gone.filter((topic) => topic.status === one).length }));
  const head: Block[] = [
    { kind: "heading", level: 1, runs: plain(source.title) },
    text(plain(t(week ? "client.subtitle.week" : "client.subtitle", { from: day(from), date: day(to) })), true),
    ...(name ? [text(plain([name, jobTitle].filter(Boolean).join(", ")), true)] : []),
    ...(gone.length > 0
      ? [
          text(
            plain(
              t("client.summary", {
                count: t("client.count", { n: gone.length }),
                parts: counts
                  .filter(({ n }) => n > 0)
                  .map(({ one, n }) => t(COUNTS[one], { n }))
                  .join(", "),
              }),
            ),
          ),
        ]
      : []),
  ];

  /** By epic for a project; a week tells what moved in it first, and what is done before the rest. */
  const told = TOLD.flatMap((one) => gone.filter((topic) => topic.status === one));
  const hasMoved = ({ movedThisWeek, doneThisWeek }: DocTopic) => movedThisWeek || doneThisWeek;
  const still = week ? told.filter((topic) => !hasMoved(topic)) : [];
  const groups = week
    ? [{ title: "", topics: told.filter(hasMoved) }]
    : [
        ...source.epics.map((epic) => ({ title: epic.title, topics: gone.filter(({ epicId }) => epicId === epic.id) })),
        { title: t("client.other_topics"), topics: gone.filter(({ epicId }) => epicId === null) },
      ];
  const titled = !week && gone.some(({ epicId }) => epicId !== null);
  const topics = groups
    .filter((group) => group.topics.length > 0)
    .flatMap((group) => [...(titled ? [heading(3, group.title)] : []), ...topicTable(group.topics)]);

  const open = gone.filter((topic) => isOpen(topic.status));
  const tasksOf = ({ id }: DocTopic) => (tasks.get(id) ?? []).filter(({ key }) => ticked.has(key));
  const left = (
    ticked.has(TODO)
      ? open.filter((topic) => !week || topic.dueOn !== null || tasksOf(topic).length > 0)
      : open.filter((topic) => tasksOf(topic).length > 0)
  ).toSorted((a, b) => (a.dueOn ?? "9").localeCompare(b.dueOn ?? "9"));
  const leftCell = (topic: DocTopic): Block[] => [
    text(strong(topic.title)),
    ...tasksOf(topic).map(({ runs }): Block => ({ kind: "item", mark: "☐", runs })),
  ];

  const section = (title: Key, blocks: Block[]) => (blocks.length > 0 ? [heading(2, t(title)), ...blocks] : []);
  const known = new Set(source.known);
  // A title may name another record: it loses that first, or it would come out with the number.
  const said = (title: string) => textOf(cleanRuns(plain(title), { known, titleOf: () => undefined, t }));
  const titles = new Map([
    ...gone.map(({ id, title }) => [topicKey(id), said(title)] as const),
    ...source.epics
      .filter(({ id }) => titled && gone.some(({ epicId }) => epicId === id))
      .map(({ id, title }) => [shortId("epic", id), said(title)] as const),
  ]);
  const naming = { known, titleOf: (id: string) => titles.get(id), t };
  const blocks = [
    ...head,
    ...section(week ? "client.topics.week" : "client.topics", topics),
    ...section(topics.length > 0 ? "client.other_topics" : "client.topics", topicTable(still)),
    ...section(
      week ? "client.decisions.week" : "client.decisions",
      table(decisions, [
        [t("client.col.date"), 20, ({ at }) => [text(plain(dateText(language, new Date(at))))]],
        [
          t("client.col.decision"),
          80,
          (one) => [text(strong(going.get(one.topicId)?.title ?? "")), ...texts.blocks(one.text)],
        ],
      ]),
    ),
    ...section(
      "client.questions",
      table(questions, [
        [t("client.col.question"), 56, (one) => [text(plain(one.text))]],
        [t("client.col.asked"), 22, ({ askedTo }) => (askedTo ? [text(plain(askedTo))] : [])],
        [t("client.col.expected"), 22, ({ expectedOn }) => (expectedOn ? [text(plain(day(expectedOn)))] : [])],
      ]),
    ),
    ...section("client.todo", table(left, [[t("client.col.topic"), 78, leftCell], columns.due])),
  ];
  return { title: source.title, author: name, language, blocks: cleanBlocks(blocks, naming) };
}
