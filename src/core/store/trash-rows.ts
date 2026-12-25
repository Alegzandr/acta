/** The rows of the trash: which tables hold records, what is under one, what it is in, and what was deleted on its own. */
import { invalid } from "../error.ts";
import type { Author, RecordKind, RecordRef, TrashCounts, TrashRef } from "../model.ts";
import type { Store } from "./store.ts";

type Holder = "project" | "epic" | "topic" | "note" | "entry";

interface Kind {
  table: string;
  /** What a row of the trash shows of it. */
  label: string;
  /** What it may be in, the widest first: columns `<holder>_id`. */
  holders: readonly Holder[];
}

const excerpt = "substr(x.text, 1, 80)";
const OWNER = ["project", "epic", "topic"] as const;

/** Containers before what they hold. */
export const KINDS: Record<RecordKind, Kind> = {
  project: { table: "projects", label: "x.title", holders: [] },
  epic: { table: "epics", label: "x.title", holders: ["project"] },
  topic: { table: "topics", label: "x.title", holders: ["project", "epic"] },
  note: { table: "notes", label: excerpt, holders: ["project"] },
  contact: { table: "contacts", label: "x.name", holders: ["project", "epic"] },
  entry: { table: "entries", label: excerpt, holders: ["topic"] },
  kb: { table: "kb_entries", label: "x.title", holders: OWNER },
  folder: { table: "folders", label: "x.path", holders: OWNER },
  question: { table: "questions", label: excerpt, holders: OWNER },
  transcript: { table: "transcripts", label: "x.title", holders: OWNER },
  vaultEntry: { table: "vault_entries", label: "x.title", holders: ["project", "epic"] },
  attachment: { table: "attachments", label: "x.name", holders: ["epic", "topic", "entry", "note"] },
};

export const ALL_KINDS = Object.keys(KINDS) as RecordKind[];
/** Containers first. An import comes before a project: it may hold one. */
export const rank = ({ kind }: TrashRef) => (kind === "import" ? -1 : ALL_KINDS.indexOf(kind));

/** The table of a record, whatever the page sent as its kind. */
export function tableOfRecord({ kind }: RecordRef): string {
  if (!Object.hasOwn(KINDS, kind)) throw invalid("unknown kind of record");
  return KINDS[kind].table;
}

/** What identifies one delete: its batch, or for records trashed before batches (or by an import) their time. */
export const batch = (row: string) => `coalesce(${row}.deleted_batch, CAST(${row}.deleted_at AS TEXT))`;

/** SQL: row `x` was deleted on its own, not with something that holds it, nor with an undone import. */
export const deletedAlone = (kind: RecordKind) =>
  [
    ...KINDS[kind].holders.map(
      (h) => `(SELECT ${batch("o")} FROM ${KINDS[h].table} o WHERE o.id = x.${h}_id) IS NOT ${batch("x")}`,
    ),
    "NOT EXISTS (SELECT 1 FROM imports i WHERE i.uuid = x.deleted_batch AND i.undone_at IS NOT NULL)",
  ].join(" AND ");

/** SQL: the import whose UUID is `uuid` was undone and something of it is in the trash. Its UUID is its delete batch. */
export const waiting = (uuid: string) =>
  `(${ALL_KINDS.map((kind) => `EXISTS (SELECT 1 FROM ${KINDS[kind].table} b WHERE b.deleted_batch = ${uuid})`).join(" OR ")})`;

export interface Part {
  kind: RecordKind;
  table: string;
  /** A condition on the rows of `table`, whose parameters are `params`. */
  where: string;
  params: number[];
}

const IN_EPIC = "topic_id IN (SELECT id FROM topics WHERE epic_id = ?)";

const UNDER: Partial<Record<RecordKind, Partial<Record<RecordKind, string>>>> = {
  project: {
    ...Object.fromEntries(ALL_KINDS.filter((k) => k !== "entry").map((k) => [k, "project_id = ?"])),
    project: "id = ?",
    entry: "topic_id IN (SELECT id FROM topics WHERE project_id = ?)",
  },
  epic: {
    epic: "id = ?",
    topic: "epic_id = ?",
    contact: "epic_id = ?",
    vaultEntry: "epic_id = ?",
    entry: IN_EPIC,
    kb: `epic_id = ? OR ${IN_EPIC}`,
    folder: `epic_id = ? OR ${IN_EPIC}`,
    question: `epic_id = ? OR ${IN_EPIC}`,
    transcript: `epic_id = ? OR ${IN_EPIC}`,
    attachment: `epic_id = ? OR ${IN_EPIC} OR entry_id IN (SELECT id FROM entries WHERE ${IN_EPIC})`,
  },
  topic: {
    topic: "id = ?",
    entry: "topic_id = ?",
    kb: "topic_id = ?",
    folder: "topic_id = ?",
    question: "topic_id = ?",
    transcript: "topic_id = ?",
    attachment: "topic_id = ? OR entry_id IN (SELECT id FROM entries WHERE topic_id = ?)",
  },
  entry: { entry: "id = ?", attachment: "entry_id = ?" },
  note: { note: "id = ?", attachment: "note_id = ?" },
};

/** Of an undone import: what went with it, and everything under that. */
const UNDER_IMPORT = ((): Record<RecordKind, string> => {
  const own = "deleted_batch = (SELECT uuid FROM imports WHERE id = ? AND undone_at IS NOT NULL)";
  const of = (table: string, where = own) => `SELECT id FROM ${table} WHERE ${where}`;
  const inProject = `${own} OR project_id IN (${of("projects")})`;
  const inEpic = `${inProject} OR epic_id IN (${of("epics")})`;
  const inTopic = `${inEpic} OR topic_id IN (${of("topics", inEpic)})`;
  const entry = `${own} OR topic_id IN (${of("topics", inEpic)})`;
  return {
    ...{ project: own, epic: inProject, topic: inEpic, note: inProject, contact: inEpic, entry },
    ...{ kb: inTopic, folder: inTopic, question: inTopic, transcript: inTopic, vaultEntry: inEpic },
    attachment: `${inTopic} OR note_id IN (${of("notes")}) OR entry_id IN (${of("entries", entry)})`,
  };
})();

/** A record, or an undone import, and everything it holds, table by table. */
export function cascade(record: TrashRef): Part[] {
  if (record.kind !== "import") tableOfRecord(record);
  const under = record.kind === "import" ? UNDER_IMPORT : (UNDER[record.kind] ?? { [record.kind]: "id = ?" });
  return Object.entries(under).map(([kind, where]) => ({
    kind: kind as RecordKind,
    table: KINDS[kind as RecordKind].table,
    where,
    params: Array<number>(where.split("?").length - 1).fill(record.id),
  }));
}

/** What a record is directly in. */
export function parentOf(store: Store, record: RecordRef): RecordRef | null {
  const { table, holders } = KINDS[record.kind];
  if (holders.length === 0) return null;
  const columns = holders.map((h) => `${h}_id AS ${h}`).join(", ");
  const row = store.get<Record<Holder, number | null>>(`SELECT ${columns} FROM ${table} WHERE id = ?`, record.id);
  const holder = row && holders.findLast((h) => row[h] !== null);
  return holder ? { kind: holder, id: row[holder] as number } : null;
}

const IS_TRASHED_IMPORT = `SELECT x.undone_at IS NOT NULL AND ${waiting("x.uuid")} AS trashed
  FROM imports x WHERE x.id = ?`;

/** Null when the record is not here at all. An import is in the trash while something of it is. */
export function isTrashed(store: Store, record: TrashRef): boolean | null {
  const row = store.get<{ trashed: number }>(
    record.kind === "import"
      ? IS_TRASHED_IMPORT
      : `SELECT deleted_at IS NOT NULL AS trashed FROM ${tableOfRecord(record)} WHERE id = ?`,
    record.id,
  );
  return row ? row.trashed === 1 : null;
}

/** The undone import a record went to the trash with, if any. */
export const undoneWith = (store: Store, record: RecordRef): number | null =>
  store.value<number>(
    `SELECT i.id FROM ${tableOfRecord(record)} x JOIN imports i ON i.uuid = x.deleted_batch
     WHERE x.id = ? AND i.undone_at IS NOT NULL`,
    record.id,
  ) ?? null;

export const sameRef = (a: TrashRef, b: TrashRef) => a.kind === b.kind && a.id === b.id;

/** Everything the record is in that is in the trash, the nearest first. What went with an undone import is that import. */
export function trashedAbove(store: Store, record: RecordRef): TrashRef[] {
  const above: TrashRef[] = [];
  for (let at = parentOf(store, record); at; at = parentOf(store, at)) {
    if (!isTrashed(store, at)) continue;
    const id = undoneWith(store, at);
    const row: TrashRef = id === null ? at : { kind: "import", id };
    if (!above.some((other) => sameRef(other, row))) above.push(row);
  }
  return above;
}

/** A row of the trash: what was deleted on its own, or an undone import. */
export interface Root {
  record: TrashRef;
  projectId: number | null;
  label: string;
  deletedAt: number;
  deletedBy: Author | null;
}

const projectOf = (kind: RecordKind) =>
  kind === "project"
    ? "x.id"
    : kind === "entry"
      ? "(SELECT project_id FROM topics t WHERE t.id = x.topic_id)"
      : "x.project_id";

/**
 * No index holds the entries in the trash, and reading every entry for them
 * takes a quarter of a second on years of work: they are the ones that are in
 * the index of all and not in the index of the live ones.
 */
const TRASHED_ENTRIES = `AND x.id IN (SELECT id FROM entries INDEXED BY entries_topic
  EXCEPT SELECT id FROM entries INDEXED BY entries_live WHERE deleted_at IS NULL)`;

const ROOTS = [
  ...ALL_KINDS.map(
    (kind) => `SELECT '${kind}' AS kind, x.id AS id, ${projectOf(kind)} AS projectId, ${KINDS[kind].label} AS label,
      x.deleted_at AS deletedAt, x.deleted_by AS deletedBy
    FROM ${KINDS[kind].table} x WHERE x.deleted_at IS NOT NULL ${kind === "entry" ? TRASHED_ENTRIES : ""} AND ${deletedAlone(kind)}`,
  ),
  `SELECT 'import', x.id, x.project_id, '', x.undone_at, x.undone_by
   FROM imports x WHERE x.undone_at IS NOT NULL AND ${waiting("x.uuid")}`,
].join(" UNION ALL ");

/** Every row of the trash, newest first. */
export const roots = (store: Store): Root[] =>
  store
    .all<Omit<Root, "record"> & TrashRef>(
      `SELECT * FROM (${ROOTS}) ORDER BY deletedAt DESC, kind = 'import', kind, id DESC`,
    )
    .map(({ kind, id, ...row }) => ({ record: { kind, id }, ...row }));

/** What names a contact: table, column, and the column of the record. */
export const NAMING = [
  ["questions", "asked_contact_id", "id"],
  ["topics", "report_contact_id", "id"],
  ["epics", "report_contact_id", "id"],
  ["notes", "report_contact_id", "id"],
  ["transcript_people", "contact_id", "transcript_id"],
] as const;

/** Rows by table. */
/** SQL: nothing names contact `x`. */
export const CONTACT_UNNAMED = NAMING.map(
  ([table, column]) => `NOT EXISTS (SELECT 1 FROM ${table} WHERE ${column} = x.id)`,
).join(" AND ");
export type Rows = Map<string, Set<number>>;
export const idList = (rows: Rows, table: string) => JSON.stringify([...(rows.get(table) ?? [])]);

/** How many records, live or trashed, name a contact, those of `rows` left out. */
export function namedOutside(store: Store, contactId: number, rows: Rows = new Map()): number {
  const counts = NAMING.map(([table, column, record]) => {
    const ids = idList(rows, table === "transcript_people" ? "transcripts" : table);
    return store.value<number>(
      `SELECT count(*) FROM ${table} WHERE ${column} = ? AND ${record} NOT IN (SELECT value FROM json_each(?))`,
      contactId,
      ids,
    ) as number;
  });
  return counts.reduce((a, b) => a + b, 0);
}

/** The trashed rows at and under `records`. */
export function rowsUnder(store: Store, records: readonly TrashRef[]): Rows {
  const rows: Rows = new Map();
  for (const { table, where, params } of records.flatMap(cascade)) {
    const ids = rows.get(table) ?? new Set();
    rows.set(table, ids);
    const found = `SELECT id FROM ${table} WHERE (${where}) AND deleted_at IS NOT NULL`;
    for (const { id } of store.all<{ id: number }>(found, ...params)) ids.add(id);
  }
  return rows;
}

/** What an undone import holds in the trash, as its row counts it; of `rows` alone when given. */
export function undoneCounts(store: Store, id: number, rows?: Rows): TrashCounts {
  const counts: TrashCounts = {};
  const count = (name: keyof TrashCounts, table: string, only = "TRUE") => {
    const n = store.value<number>(
      `SELECT count(*) FROM ${table} x JOIN imports i ON i.uuid = x.deleted_batch
       WHERE i.id = ? AND i.undone_at IS NOT NULL AND ${only} ${rows ? "AND x.id IN (SELECT value FROM json_each(?))" : ""}`,
      ...[id, ...(rows ? [idList(rows, table)] : [])],
    );
    if (n) counts[name] = n;
  };
  for (const kind of ALL_KINDS) {
    const { table } = KINDS[kind];
    if (kind === "kb") for (const one of ["memory", "document"] as const) count(one, table, `x.kind = '${one}'`);
    // Acta's own events are not records, and the folder it linked is said apart.
    else if (kind === "entry") count(kind, table, "x.kind <> 'system'");
    else count(kind, table, kind === "folder" ? "x.id IS NOT i.folder_id" : "TRUE");
  }
  return counts;
}

export const totalOf = (counts: TrashCounts) => Object.values(counts).reduce((sum, n) => sum + n, 0);

/** Its title, or the start of its text, in the trash or not. */
export const labelOf = (store: Store, { kind, id }: RecordRef): string | null =>
  store.value<string>(`SELECT ${KINDS[kind].label} FROM ${KINDS[kind].table} x WHERE id = ?`, id) ?? null;
