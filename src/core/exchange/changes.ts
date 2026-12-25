/**
 * "Show what changes" in the import's preview (components-app.md 5): what an
 * import does to each topic and epic. What the merge is about to write is read
 * before it runs, then compared with what it left.
 */
import type { RecordRef, Status } from "../model.ts";
import type { Store } from "../store/store.ts";
import type { Written } from "./import.ts";

export const GAINS = {
  /** Those people or Claude Code wrote, not Acta's own events. */
  entries: 0,
  entriesChanged: 0,
  questions: 0,
  questionsChanged: 0,
  notes: 0,
  knowledge: 0,
  knowledgeChanged: 0,
  files: 0,
  transcripts: 0,
  contacts: 0,
};
/** What a topic, an epic or the project around them gains. */
export type Gains = typeof GAINS;

export interface ImportChange {
  /** A new one's id is the one it gets if nothing else is created before the import. */
  record: RecordRef & { kind: "epic" | "topic" };
  title: string;
  /** A topic's, after the import. */
  status: Status | null;
  isNew: boolean;
  /** The title it has here, when the import changes it. */
  renamedFrom: string | null;
  changed: { status: boolean; state: boolean; description: boolean; due: boolean; priority: boolean; report: boolean };
  gains: Gains;
}

export interface ImportChanges {
  /** The new ones first, then those changed, in the tree's order. */
  rows: ImportChange[];
  /** What changes outside any topic or epic. */
  elsewhere: Gains;
}

interface Shown {
  title: string;
  status: Status | null;
  state: string;
  description: string;
  due: string | null;
  priority: string | null;
  report: string;
}

/** What a record says, to compare; not its times or its place in a list. Null: only new ones are counted. */
const CONTENT: Record<string, string | null> = {
  entries: "text, deleted_at IS NULL",
  questions: `text, asked_contact_id, expected_on, status, answer, resolved_at, project_id, epic_id, topic_id,
    deleted_at IS NULL`,
  kb_entries: "kind, title, summary, body, state, project_id, epic_id, topic_id, deleted_at IS NULL",
  notes: null,
  transcripts: null,
  attachments: null,
  contacts: null,
};

const GAIN: Record<string, readonly [keyof Gains, keyof Gains | null]> = {
  entries: ["entries", "entriesChanged"],
  questions: ["questions", "questionsChanged"],
  kb_entries: ["knowledge", "knowledgeChanged"],
  notes: ["notes", null],
  transcripts: ["transcripts", null],
  attachments: ["files", null],
  contacts: ["contacts", null],
};

const OWNER: Record<string, string> = {
  entries: "SELECT topic_id AS topic, NULL AS epic FROM entries WHERE id = ?",
  notes: "SELECT filed_topic_id AS topic, filed_epic_id AS epic FROM notes WHERE id = ?",
  kb_entries: "SELECT topic_id AS topic, epic_id AS epic FROM kb_entries WHERE id = ?",
  questions: "SELECT topic_id AS topic, epic_id AS epic FROM questions WHERE id = ?",
  transcripts: "SELECT topic_id AS topic, epic_id AS epic FROM transcripts WHERE id = ?",
  attachments: `SELECT coalesce(a.topic_id, e.topic_id, n.filed_topic_id) AS topic, coalesce(a.epic_id, n.filed_epic_id) AS epic
    FROM attachments a LEFT JOIN entries e ON e.id = a.entry_id LEFT JOIN notes n ON n.id = a.note_id WHERE a.id = ?`,
};

const OWNER_NONE = "SELECT NULL AS topic, NULL AS epic WHERE ? > 0";

/** Undefined when the record is not here. */
const content = (store: Store, table: string, uuid: string) =>
  store.value<string>(`SELECT json_array(${CONTENT[table] ?? "''"}) FROM ${table} WHERE uuid = ?`, uuid);

const shown = (store: Store, table: string, id: number) =>
  store.get<Shown>(
    `SELECT title, ${table === "topics" ? "status, priority" : "NULL AS status, NULL AS priority"}, state, description, due_on AS due,
            json_array(report_contact_id, reported_at) AS report FROM ${table} WHERE id = ?`,
    id,
  );

/** The live epics and topics as the sidebar draws them: a project's topics outside any epic, then each epic and its topics, closed ones last. */
const TREE = `
  SELECT 'epic' AS kind, e.id, p.position AS pp, p.id AS pid, 1 AS inEpic, e.position AS ep, e.id AS eid, 0 AS isTopic,
         0 AS closed, 0 AS pos
  FROM epics e JOIN projects p ON p.id = e.project_id WHERE e.deleted_at IS NULL AND p.deleted_at IS NULL
  UNION ALL
  SELECT 'topic', t.id, p.position, p.id, t.epic_id IS NOT NULL, e.position, e.id, 1, t.status IN ('done', 'dropped'),
         t.position
  FROM topics t JOIN projects p ON p.id = t.project_id LEFT JOIN epics e ON e.id = t.epic_id
  WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND e.deleted_at IS NULL
  ORDER BY pp, pid, inEpic, ep, eid, isTopic, closed, pos, 2`;

/** Reads what `written` are now. The function it returns, called after the merge, says what changed. */
export function readBefore(store: Store, written: Written[]): () => ImportChanges {
  const known = new Map<string, string>();
  const before = new Map<string, Shown>();
  const key = (table: string, id: number | string) => `${table} ${id}`;
  for (const { table, stamp } of written) {
    if (table === "epics" || table === "topics") {
      const id = store.value<number>(`SELECT id FROM ${table} WHERE uuid = ?`, stamp.uuid);
      const was = id === undefined ? undefined : shown(store, table, id);
      if (was) before.set(key(table, id as number), was);
    } else if (Object.hasOwn(CONTENT, table)) {
      const text = content(store, table, stamp.uuid);
      if (text !== undefined) known.set(key(table, stamp.uuid), text);
    }
  }

  return () => {
    const elsewhere = { ...GAINS };
    const touched = new Map<string, Gains>();
    const gainsOf = (at: string) => {
      const gains = touched.get(at) ?? { ...GAINS };
      touched.set(at, gains);
      return gains;
    };
    for (const { table, stamp } of written) {
      const was = known.get(key(table, stamp.uuid));
      // Live, and with the file's version: what it trashes is not shown, nor
      // a file left out. A new contact may have been widened since.
      const id = store.value<number>(
        `SELECT id FROM ${table} WHERE uuid = ? AND (? OR updated_at = ?) AND deleted_at IS NULL`,
        ...[stamp.uuid, Number(was === undefined), stamp.updated_at],
      );
      if (id === undefined) continue;
      if (table === "epics" || table === "topics") {
        gainsOf(key(table, id));
        continue;
      }
      const [added, changed] = GAIN[table] ?? [null, null];
      const gain = was === undefined ? added : changed;
      if (!gain || (was !== undefined && content(store, table, stamp.uuid) === was)) continue;
      if (table === "entries" && store.get("SELECT 1 FROM entries WHERE id = ? AND seq IS NULL", id)) continue;
      const owner = store.get<{ topic: number | null; epic: number | null }>(OWNER[table] ?? OWNER_NONE, id);
      const at = owner?.topic ? key("topics", owner.topic) : owner?.epic ? key("epics", owner.epic) : null;
      (at === null ? elsewhere : gainsOf(at))[gain]++;
    }

    const created = new Set(
      written.flatMap(({ table, stamp }) => {
        if (table !== "epics" && table !== "topics") return [];
        const id = store.value<number>(`SELECT id FROM ${table} WHERE uuid = ?`, stamp.uuid);
        return id === undefined || before.has(key(table, id)) ? [] : [key(table, id)];
      }),
    );
    const rows = store.all<{ kind: "epic" | "topic"; id: number }>(TREE).flatMap(({ kind, id }): ImportChange[] => {
      const table = kind === "epic" ? "epics" : "topics";
      const at = key(table, id);
      const gains = touched.get(at);
      const now = gains && shown(store, table, id);
      if (!now) return [];
      const was = before.get(at) ?? now;
      const changed = {
        status: was.status !== now.status,
        state: was.state !== now.state,
        description: was.description !== now.description,
        due: was.due !== now.due,
        priority: was.priority !== now.priority,
        report: was.report !== now.report,
      };
      const renamedFrom = was.title === now.title ? null : was.title;
      const isNew = created.has(at);
      const any = Object.values(changed).includes(true) || Object.values(gains).some((n) => n > 0);
      if (!isNew && renamedFrom === null && !any) return [];
      return [{ record: { kind, id }, title: now.title, status: now.status, isNew, renamedFrom, changed, gains }];
    });
    return { rows: [...rows.filter((r) => r.isNew), ...rows.filter((r) => !r.isNew)], elsewhere };
  };
}
