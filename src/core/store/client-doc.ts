/**
 * What a project can tell its client (ADR 0024): the state of its topics, the
 * decisions, the open questions. Read once, when the export opens: the person
 * chooses among this and nothing else. It never reads the vault, notes,
 * progress, discussions, knowledge, transcripts, links, files, folders nor the
 * trash.
 */
import { addDays, type IsoDate, midnight } from "../date.ts";
import { invalid } from "../error.ts";
import { ID_PREFIX, parseShortId, type RecordKind, type Status, shortId } from "../model.ts";
import { overviewLists, WEEK_DAYS } from "./overview.ts";
import { profile } from "./people.ts";
import { findQuestions } from "./questions.ts";
import { project } from "./records.ts";
import type { Store } from "./store.ts";

export interface DocTopic {
  id: number;
  epicId: number | null;
  title: string;
  status: Status;
  dueOn: IsoDate | null;
  state: string;
  description: string;
  /** Done now, and marked so in the last 7 days. */
  doneThisWeek: boolean;
  /** In the last 7 days it was made, its status, state or due date changed, or something was logged in it. */
  movedThisWeek: boolean;
}

export interface DocDecision {
  id: number;
  topicId: number;
  at: number;
  text: string;
  thisWeek: boolean;
}

export interface DocQuestion {
  id: number;
  /** Null for a question of the project or of an epic. */
  topicId: number | null;
  text: string;
  askedTo: string | null;
  expectedOn: IsoDate | null;
}

export interface DocSource {
  projectId: number;
  title: string;
  author: { name: string | null; jobTitle: string | null };
  /** The first and the last of the last 7 days. */
  week: { from: IsoDate; to: IsoDate };
  epics: { id: number; title: string }[];
  /** In the tree's order: outside any epic first. */
  topics: DocTopic[];
  /** Oldest first. */
  decisions: DocDecision[];
  questions: DocQuestion[];
  /** The records that these texts name by their number and that are there, in the trash included. */
  known: string[];
  /** What was left out of the last export, by id: also what is answered or in the trash, and may be back. */
  left: string[];
}

const TABLES: Record<RecordKind, string> = {
  ...{ project: "projects", epic: "epics", topic: "topics", entry: "entries", note: "notes", kb: "kb_entries" },
  ...{ folder: "folders", question: "questions", contact: "contacts", attachment: "attachments" },
  ...{ transcript: "transcripts", vaultEntry: "vault_entries" },
};

/** One look at each table that is named, for all the texts. */
function knownRecords(store: Store, texts: readonly string[]): string[] {
  const named = new Map<string, Set<number>>();
  for (const text of texts) {
    for (const [, prefix, id] of text.matchAll(/(?<![A-Za-z])([A-Z]{1,2})-([1-9]\d{0,14})(?!\d)/g)) {
      named.set(prefix as string, (named.get(prefix as string) ?? new Set()).add(Number(id)));
    }
  }
  return (Object.keys(TABLES) as RecordKind[]).flatMap((kind) => {
    const ids = named.get(ID_PREFIX[kind]);
    if (!ids) return [];
    return store
      .all<{ id: number }>(
        `SELECT id FROM ${TABLES[kind]} WHERE id IN (SELECT value FROM json_each(?))`,
        JSON.stringify([...ids]),
      )
      .map(({ id }) => shortId(kind, id));
  });
}

const key = (projectId: number) => `clientdoc.${shortId("project", projectId)}`;

export function docSource(store: Store, projectId: number, today: IsoDate): DocSource {
  return store.read(() => {
    const { title } = project(store, projectId);
    const from = addDays(today, 1 - WEEK_DAYS);
    const since = midnight(from);
    const [done = []] = overviewLists(store, { level: "project", id: projectId }, ["done"], today);
    const doneNow = new Set(done.map(({ record }) => record.id));
    const epics = store.all<{ id: number; title: string }>(
      "SELECT id, title FROM epics WHERE project_id = ? AND deleted_at IS NULL ORDER BY position, id",
      projectId,
    );
    const topics = store.all<Omit<DocTopic, "doneThisWeek" | "movedThisWeek">>(
      `SELECT t.id, t.epic_id AS epicId, t.title, t.status, t.due_on AS dueOn, t.state, t.description
       FROM topics t LEFT JOIN epics e ON e.id = t.epic_id
       WHERE t.project_id = ? AND t.deleted_at IS NULL
       ORDER BY t.epic_id IS NOT NULL, e.position, t.epic_id, t.position, t.id`,
      projectId,
    );
    const moved = new Set(
      store
        .all<{ id: number }>(
          `SELECT DISTINCT e.topic_id AS id FROM topics t JOIN entries e ON e.topic_id = t.id
           WHERE t.project_id = ? AND t.deleted_at IS NULL AND e.deleted_at IS NULL AND e.created_at >= ?
             AND (e.kind <> 'system' OR e.event IN ('created', 'status', 'state', 'due'))`,
          ...[projectId, since],
        )
        .map(({ id }) => id),
    );
    const decisions = store.all<Omit<DocDecision, "thisWeek">>(
      `SELECT e.id, e.topic_id AS topicId, e.created_at AS at, e.text
       FROM entries e JOIN topics t ON t.id = e.topic_id
       WHERE t.project_id = ? AND t.deleted_at IS NULL AND e.kind = 'decision' AND e.deleted_at IS NULL
       ORDER BY e.created_at, e.id`,
      projectId,
    );
    const questions = findQuestions(store, projectId, { statuses: ["open"] });
    const texts = [
      ...[...epics, ...topics].map((one) => one.title),
      ...topics.flatMap(({ state, description }) => [state, description]),
      ...[...decisions, ...questions].map((one) => one.text),
    ];
    const { name, jobTitle } = profile(store);
    return {
      ...{ projectId, title, author: { name, jobTitle }, week: { from, to: today }, epics },
      topics: topics.map((topic) => ({
        ...topic,
        doneThisWeek: doneNow.has(topic.id),
        movedThisWeek: moved.has(topic.id),
      })),
      decisions: decisions.map((decision) => ({ ...decision, thisWeek: decision.at >= since })),
      questions: questions.map((question) => ({
        id: question.id,
        topicId: question.owner.level === "topic" ? question.owner.id : null,
        text: question.text,
        askedTo: question.askedTo && !question.askedTo.inTrash ? question.askedTo.name : null,
        expectedOn: question.expectedOn,
      })),
      known: knownRecords(store, texts),
      left: leftOut(store, projectId),
    };
  });
}

/** An id, or the part of the document that says what is left to do. */
const isLeft = (id: unknown): id is string =>
  id === "todo" ||
  (typeof id === "string" && ["topic", "entry", "question"].some((kind) => parseShortId(kind as "topic", id) !== null));

function leftOut(store: Store, projectId: number): string[] {
  try {
    const kept: unknown = JSON.parse(store.localValue(key(projectId)) ?? "[]");
    return Array.isArray(kept) ? kept.filter(isLeft) : [];
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return [];
  }
}

/** For the next export of this project. Always false: nothing on screen reads it again. */
export function keepLeftOut(store: Store, { projectId, left }: { projectId: number; left: string[] }): false {
  if (!Array.isArray(left) || !left.every(isLeft)) throw invalid("not what an export leaves out");
  project(store, projectId);
  store.setLocalValue(key(projectId), left.length > 0 ? JSON.stringify(left) : null);
  return false;
}
