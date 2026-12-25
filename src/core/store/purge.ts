/**
 * Deleting from the trash for good (data.md 11, requests 25 and 30; ADR 0006):
 * the chosen trashed records and everything under them in one transaction,
 * then the references other rows hold to them, then the file contents that
 * nothing names any more. It cannot be undone and leaves no history. Only the
 * app calls it: there is no MCP tool and no agent command for it.
 */
import { invalid } from "../error.ts";
import { type RecordKind, type RecordRef, refId, shortId, type TrashCounts, type TrashRef } from "../model.ts";
import { newUuid } from "../time.ts";
import { type PurgedContent, type Swept, sweepBlobs } from "./blobs.ts";
import { refreshLinkIndex } from "./folders.ts";
import { dropWaitingMarks, forgetPurged } from "./imports-purge.ts";
import { liveBeforePurge, replacedBy } from "./kb-states.ts";
import { forgetOpenFiles } from "./open-files.ts";
import { followMerges } from "./people.ts";
import type { Store } from "./store.ts";
import { dropStale } from "./trash-dates.ts";
import {
  ALL_KINDS,
  CONTACT_UNNAMED,
  cascade,
  idList,
  isTrashed,
  KINDS,
  namedOutside,
  type Rows,
  roots,
  rowsUnder,
  sameRef,
  tableOfRecord,
  totalOf,
  undoneCounts,
  undoneWith,
} from "./trash-rows.ts";
import { dropUnusedForeignKeys } from "./vault.ts";

/** Rows deleted for good by kind, those under the chosen ones included; kinds with none are left out. */
export type Counts = Partial<Record<RecordKind, number>>;

/**
 * Why a chosen row stayed: restored or gone meanwhile, something live is under
 * it, a contact still named, or an undone import that holds something deleted
 * on its own which was not chosen, or stays.
 */
export type Kept = "notInTrash" | "holdsLive" | "named" | "holdsSeparate";

export interface PurgeReport extends Swept {
  counts: Counts;
  skipped: { record: TrashRef; why: Kept }[];
}

export interface PurgePreview {
  /** The chosen rows that would go. */
  chosen: TrashRef[];
  /** Records of other rows of the trash that would go with them, deleted separately under one of them. */
  separate: number;
  /** Chosen projects, and the topics and notes in the trash under them. */
  projects: number;
  topics: number;
  notes: number;
  /** Chosen undone imports, and their records that would go. */
  imports: number;
  importCounts: TrashCounts;
}

/**
 * Who asked: the person, and then an undone import does not take what was
 * deleted on its own under it unless that was chosen too, or its date, which
 * waited for everything under it.
 */
type By = "hand" | "date";

const IDS = "(SELECT value FROM json_each(?))";
const has = (rows: Rows, table: string) => (rows.get(table)?.size ?? 0) > 0;

function holdsLive(store: Store, record: TrashRef): boolean {
  return cascade(record).some(({ table, where, params }) =>
    store.get(`SELECT 1 FROM ${table} WHERE (${where}) AND deleted_at IS NULL LIMIT 1`, ...params),
  );
}

/**
 * What is in the trash under an undone import and did not go with it. A
 * contact that something still names cannot be chosen and holds nothing back.
 */
function separateUnder(store: Store, id: number): Rows {
  const rows: Rows = new Map();
  for (const { kind, table, where, params } of cascade({ kind: "import", id })) {
    const found = store.all<{ id: number }>(
      `SELECT x.id FROM (SELECT * FROM ${table} WHERE ${where}) x
       WHERE x.deleted_at IS NOT NULL AND x.deleted_batch IS NOT (SELECT uuid FROM imports WHERE id = ?)
         ${kind === "contact" ? `AND ${CONTACT_UNNAMED}` : ""}`,
      ...params,
      id,
    );
    if (found.length > 0) rows.set(table, new Set(found.map((row) => row.id)));
  }
  return rows;
}

/** The same as rows of the trash: those of `all` that hold them. */
export function separateRows(store: Store, id: number, all: readonly TrashRef[]): TrashRef[] {
  const under = separateUnder(store, id);
  if (under.size === 0) return [];
  const imports = new Set(
    [...under.keys()].flatMap((table) =>
      store
        .all<{ id: number }>(
          `SELECT DISTINCT i.id FROM ${table} x JOIN imports i ON i.uuid = x.deleted_batch
           WHERE i.undone_at IS NOT NULL AND x.id IN ${IDS}`,
          idList(under, table),
        )
        .map((row) => row.id),
    ),
  );
  return all.filter((row) =>
    row.kind === "import" ? imports.has(row.id) : under.get(tableOfRecord(row))?.has(row.id),
  );
}

/** What went to the trash with an undone import, and nothing that was there before under it. */
const batchOf = (store: Store, id: number): Rows =>
  new Map(
    ALL_KINDS.map((kind) => {
      const { table } = KINDS[kind];
      const rows = store.all<{ id: number }>(
        `SELECT id FROM ${table} WHERE deleted_batch = (SELECT uuid FROM imports WHERE id = ?)`,
        id,
      );
      return [table, new Set(rows.map((row) => row.id))];
    }),
  );

/**
 * `chosen` without the undone imports that hold something deleted on its own
 * which was not chosen, neither with a record above it nor with the import it
 * went with. Again until none is left: one may have completed another.
 */
function whole(store: Store, chosen: readonly TrashRef[]): TrashRef[] {
  const isWhole = (row: TrashRef) => {
    if (row.kind !== "import") return true;
    const under = separateUnder(store, row.id);
    if (under.size === 0) return true;
    const others = chosen.filter((other) => !sameRef(other, row));
    const goes = others.map((other) =>
      other.kind === "import" ? batchOf(store, other.id) : rowsUnder(store, [other]),
    );
    return [...under].every(([table, ids]) => [...ids].every((id) => goes.some((rows) => rows.get(table)?.has(id))));
  };
  const out = chosen.findIndex((row) => !isWhole(row));
  return out < 0 ? [...chosen] : whole(store, chosen.toSpliced(out, 1));
}

interface Taken {
  /** The rows that go, but for contacts left out below. */
  chosen: TrashRef[];
  rows: Rows;
  skipped: PurgeReport["skipped"];
  /** Contacts of a purged project or epic that a record that stays names: they go to all projects. */
  lifted: number[];
  /** Contacts of an undone import that a record that stays names: they stay at their level. */
  stays: number[];
}

/** What purging `records` takes, judged together. Changes nothing. */
function taken(store: Store, records: readonly TrashRef[], by: By): Taken {
  const skipped: PurgeReport["skipped"] = [];
  let chosen = records.filter((record) => {
    const why = !isTrashed(store, record) ? "notInTrash" : holdsLive(store, record) ? "holdsLive" : null;
    if (why) skipped.push({ record, why });
    return !why;
  });
  if (by === "hand") {
    const all = chosen;
    chosen = whole(store, all);
    for (const record of all) if (!chosen.includes(record)) skipped.push({ record, why: "holdsSeparate" });
  }
  const rows = rowsUnder(store, chosen);
  const contacts = rows.get("contacts") ?? new Set<number>();
  const lifted: number[] = [];
  const stays: number[] = [];
  for (const id of [...contacts]) {
    if (namedOutside(store, id, rows) === 0) continue;
    contacts.delete(id);
    const levelGoes = store.get(
      `SELECT 1 FROM contacts WHERE id = ? AND (project_id IN ${IDS} OR epic_id IN ${IDS})`,
      id,
      idList(rows, "projects"),
      idList(rows, "epics"),
    );
    const record = { kind: "contact" as const, id };
    if (levelGoes) lifted.push(id);
    else if (chosen.some((c) => refId(c) === refId(record))) skipped.push({ record, why: "named" });
    // It went with an undone import, and its level stays.
    else stays.push(id);
  }
  return { chosen, rows, skipped, lifted, stays };
}

/** Table, column, and the table it names: what rows that stay may hold. */
const REFERENCES = [
  ["notes", "answers", "questions"],
  ["notes", "filed_question_id", "questions"],
  ["notes", "filed_topic_id", "topics"],
  ["notes", "filed_epic_id", "epics"],
  ["notes", "filed_entry_id", "entries"],
  ["notes", "report_contact_id", "contacts"],
  ["projects", "active_folder_id", "folders"],
  ["epics", "active_folder_id", "folders"],
  ["epics", "report_contact_id", "contacts"],
  ["topics", "active_folder_id", "folders"],
  ["topics", "report_contact_id", "contacts"],
  ["kb_entries", "superseded_by", "kb_entries"],
  ["kb_entries", "context_folder_id", "folders"],
  ["kb_entries", "created_topic_id", "topics"],
  ["kb_links", "folder_id", "folders"],
  ["imports", "folder_id", "folders"],
  ["attachments", "moved_from_note_id", "notes"],
  ["contacts", "merged_into", "contacts"],
  ["questions", "decision_entry_id", "entries"],
  ["questions", "asked_contact_id", "contacts"],
] as const;

/** Table, condition before the ids, and the table of the record these rows only exist for. */
const DEPENDENTS = [
  ["attachment_versions", "attachment_id", "attachments"],
  ["kb_revisions", "entry_id", "kb_entries"],
  ["kb_links", "entry_id", "kb_entries"],
  ["kb_pairs", "a", "kb_entries"],
  ["kb_pairs", "b", "kb_entries"],
  ["contact_distinct", "a", "contacts"],
  ["contact_distinct", "b", "contacts"],
  ["transcript_people", "transcript_id", "transcripts"],
  ["vault_fields", "entry_id", "vault_entries"],
  ["vault_secrets", "entry_id", "vault_entries"],
  ["vault_activity", "entry_id", "vault_entries"],
  ["read_markers", "kind = 'topic' AND record_id", "topics"],
  ["read_markers", "kind = 'kb' AND record_id", "kb_entries"],
  ["record_markers", "kind = 'question' AND record_id", "questions"],
  ["record_markers", "kind = 'contact' AND record_id", "contacts"],
] as const;

/** What the app keeps for a page or a folder in local values: content, so it goes with its record. */
const LOCAL: Record<string, (id: number) => string[]> = {
  projects: (id) => [`pagecommit.p${id}.*`, `clientdoc.P-${id}`, ...page(`P-${id}`)],
  epics: (id) => [`pagecommit.e${id}.*`, ...page(`E-${id}`)],
  topics: (id) => [`pagecommit.t${id}.*`, ...page(`T-${id}`)],
  folders: (id) => [`pagecommit.*.${id}`],
  entries: (id) => item("entry", id),
  // `about` and `alone`: the note being written that answers it.
  questions: (id) => ["question", "asked", "answer", "about", "alone"].flatMap((kind) => item(kind, id)),
  notes: (id) => item("note", id),
  contacts: (id) => [`draft.C-${id}.*`],
  kb_entries: (id) => [`draft.K-${id}.*`],
};
/** What was being typed on it, on whatever page. */
const item = (kind: string, id: number) => [`draft.*.${kind}_${id}`, `draft.*.${kind}_${id}.*`];
/** Ids are used again: a new topic must not resume the conversation of the one that had its id. */
const page = (route: string) => [
  `draft.${route}.*`,
  `message.${route}.*`,
  `browser.addresses.${route}`,
  `chat.instances.${route}`,
  `terminal.conversation.${route}`,
  // With the other agents.
  `terminal.conversation.*.${route}`,
];

/**
 * Thousands of rows may go, and few keep something: each key is only held
 * against the globs that name one of its parts, the row's own.
 */
function forgetLocal(store: Store, rows: Rows): void {
  const globs = new Map<string, string[]>();
  for (const [table, of] of Object.entries(LOCAL)) {
    for (const glob of [...(rows.get(table) ?? [])].flatMap(of)) {
      const own = glob.split(".").findLast((part) => part !== "*") ?? "";
      globs.set(own, [...(globs.get(own) ?? []), glob]);
    }
  }
  // The note being written names its project in a value: it stays, for no project.
  const projects = JSON.stringify([...(rows.get("projects") ?? [])].map(String));
  store.run(
    `UPDATE meta SET value = '0' WHERE key GLOB 'local.draft.capture.*' AND value IN (SELECT value FROM json_each(?))
       AND (key = 'local.draft.capture.project' OR key GLOB 'local.draft.capture.alone_*')`,
    projects,
  );
  const matches = (key: string, glob: string) =>
    new RegExp(`^${glob.split("*").map(RegExp.escape).join(".*")}$`, "s").test(key);
  for (const { key } of store.all<{ key: string }>("SELECT substr(key, 7) AS key FROM meta WHERE key GLOB 'local.*'")) {
    if (key.split(".").some((part) => globs.get(part)?.some((glob) => matches(key, glob)))) {
      store.run("DELETE FROM meta WHERE key = ?", `local.${key}`);
    }
  }
}

/**
 * Removes `records` and everything trashed under them, inside the caller's
 * transaction with deferred keys. File contents, dates, search index and
 * links are the caller's, once for all its records.
 */
function purgeRows(
  store: Store,
  records: readonly TrashRef[],
  by: By,
): Pick<PurgeReport, "counts" | "skipped"> & { contents: PurgedContent[] } {
  const { chosen, rows, skipped, lifted, stays } = taken(store, records, by);
  for (const id of lifted) store.run("UPDATE contacts SET project_id = NULL, epic_id = NULL WHERE id = ?", id);
  for (const id of [...lifted, ...stays]) {
    // A delete of its own from now on, so no other record's restore brings it back.
    store.run("UPDATE contacts SET deleted_batch = ? WHERE id = ?", newUuid(Date.now()), id);
  }
  closeGaps(store, rows);
  const files = idList(rows, "attachments");
  // A version had its content since the one before it was replaced, and the file has its own since the last was.
  const contents = store.all<PurgedContent>(
    `SELECT blob_id AS id, max(created_at, coalesce(
              (SELECT max(replaced_at) FROM attachment_versions WHERE attachment_id = a.id), 0)) AS since
     FROM attachments a WHERE id IN ${IDS}
     UNION ALL
     SELECT v.blob_id, max(a.created_at, coalesce(
              (SELECT max(o.replaced_at) FROM attachment_versions o WHERE o.attachment_id = a.id AND o.id < v.id), 0))
     FROM attachment_versions v JOIN attachments a ON a.id = v.attachment_id WHERE a.id IN ${IDS}`,
    files,
    files,
  );
  for (const [table, column, target] of REFERENCES) {
    if (has(rows, target)) {
      store.run(`UPDATE ${table} SET ${column} = NULL WHERE ${column} IN ${IDS}`, idList(rows, target));
    }
  }
  for (const [table, condition, target] of DEPENDENTS) {
    if (has(rows, target)) store.run(`DELETE FROM ${table} WHERE ${condition} IN ${IDS}`, idList(rows, target));
  }
  forgetLocal(store, rows);
  dropNamed(store, rows);
  markImports(store, chosen, rows);
  forgetPurged(store, rows);
  const counts: Counts = {};
  for (const kind of ALL_KINDS) {
    const { table } = KINDS[kind];
    if (!has(rows, table)) continue;
    counts[kind] = store.run(
      `DELETE FROM ${table} WHERE id IN ${IDS} AND deleted_at IS NOT NULL`,
      idList(rows, table),
    ).changes;
  }
  if (has(rows, "vault_entries")) dropUnusedForeignKeys(store);
  dropWaitingMarks(store);
  return { counts, skipped, contents };
}

/** Local values and open copies that hold the id of what went: another record will have it. */
function dropNamed(store: Store, rows: Rows): void {
  const said = (["topics", "entries", "questions"] as const).flatMap((table, i) =>
    [...(rows.get(table) ?? [])].map((id) => shortId((["topic", "entry", "question"] as const)[i] ?? "topic", id)),
  );
  if (said.length > 0) {
    // What an export for the client left out (`client-doc.ts`).
    store.run(
      `UPDATE meta SET value =
         (SELECT json_group_array(one.value) FROM json_each(meta.value) one WHERE one.value NOT IN ${IDS})
       WHERE key GLOB 'local.clientdoc.*' AND json_valid(value)`,
      JSON.stringify(said),
    );
  }
  const pages: string[] = [];
  for (const [table, kind] of [
    ["projects", "project"],
    ["epics", "epic"],
    ["topics", "topic"],
  ] as const) {
    pages.push(...[...(rows.get(table) ?? [])].map((id) => shortId(kind, id)));
  }
  if (pages.length > 0) {
    // The focus of a session or a worktree (`agent/session.ts`): `T-42`, and for a session its time.
    store.run(
      `DELETE FROM meta WHERE (key GLOB 'local.focus.session.*' OR key GLOB 'local.focus.worktree.*')
         AND substr(value, 1, instr(value || ' ', ' ') - 1) IN ${IDS}`,
      JSON.stringify(pages),
    );
  }
  forgetOpenFiles(store, rows.get("folders") ?? new Set(), new Set(pages));
  // The row stays, with no attachment: the next start still has to find the copy on the disk.
  if (has(rows, "attachments")) {
    store.run(`UPDATE open_copies SET attachment_id = 0 WHERE attachment_id IN ${IDS}`, idList(rows, "attachments"));
  }
}

/** Chains that go through a purged row go on without it. */
function closeGaps(store: Store, rows: Rows): void {
  // Who a purged contact was merged into is who the ones merged into it are.
  const contacts = rows.get("contacts") ?? new Set();
  for (const id of contacts) {
    const to = followMerges(store, id);
    if (to !== id && !contacts.has(to)) {
      store.run("UPDATE contacts SET merged_into = ? WHERE merged_into = ?", to, id);
    }
  }
  // The same for an entry purged with an undone import: what ended in it may
  // still be live again. One the person deleted ended it for good.
  const entries = rows.get("kb_entries") ?? new Set();
  liveBeforePurge(store, entries, Date.now());
  for (const id of entries) {
    if (undoneWith(store, { kind: "kb", id }) === null) continue;
    const to = replacedBy(store, id).find((next) => !entries.has(next));
    if (to !== undefined) {
      store.run("UPDATE kb_entries SET superseded_by = ? WHERE superseded_by = ? AND id <> ?", to, id, to);
    }
  }
}

/** Notes on undone imports that something of them is deleted for good. */
function markImports(store: Store, chosen: readonly TrashRef[], rows: Rows): void {
  for (const { kind, id } of chosen) {
    if (kind === "import") store.run("UPDATE imports SET purged = 1 WHERE id = ?", id);
  }
  for (const table of rows.keys()) {
    store.run(
      `UPDATE imports SET purged = 1 WHERE undone_at IS NOT NULL
         AND uuid IN (SELECT deleted_batch FROM ${table} WHERE id IN ${IDS})`,
      idList(rows, table),
    );
  }
}

/** The tables of the references to a missing row, one key for each. Reads the whole database. */
function brokenReferences(store: Store): Map<string, string> {
  const rows = store.all<{ table: string; rowid: number | null; parent: string; fkid: number }>(
    "PRAGMA foreign_key_check",
  );
  return new Map(rows.map((row) => [JSON.stringify(Object.values(row)), row.table]));
}

/** The commit would refuse them too, without a name: this says which tables hold them. */
function checkReferences(store: Store, before: Map<string, string>): void {
  const after = [...brokenReferences(store)].filter(([key]) => !before.has(key));
  const tables = [...new Set(after.map(([, table]) => table))].sort();
  if (tables.length > 0) throw invalid(`a purge would leave references in ${tables.join(", ")}`);
}

/**
 * Purges each record on its own, so that one that cannot go does not hold the
 * others. Only inside a `write` with deferred keys. The references are checked
 * once for all, and one by one only when something is wrong.
 */
export function purgeEach(
  store: Store,
  records: readonly TrashRef[],
): { counts: Counts; failed: { record: TrashRef; why: string }[] } {
  if (records.length === 0) return { counts: {}, failed: [] };
  const before = brokenReferences(store);
  const all = (checkEach: boolean) => {
    const counts: Counts = {};
    const failed: { record: TrashRef; why: string }[] = [];
    for (const record of records) {
      try {
        const one = store.write(() => {
          const done = purgeRows(store, [record], "date");
          if (checkEach) checkReferences(store, before);
          return done.counts;
        });
        for (const kind of ALL_KINDS) if (one[kind]) counts[kind] = (counts[kind] ?? 0) + one[kind];
      } catch (error) {
        failed.push({ record, why: error instanceof Error ? error.message : String(error) });
      }
    }
    return { counts, failed };
  };
  try {
    return store.write(() => {
      const done = all(false);
      checkReferences(store, before);
      return done;
    });
  } catch {
    return all(true);
  }
}

/**
 * With no broken reference before, the commit's own check is enough, and the
 * database is read again only when it refuses, to say which tables hold them.
 * With an old one it is not: SQLite counts, and an old one that goes with its
 * row would hide a new one.
 */
function purgeChosen(store: Store, choose: () => readonly TrashRef[]): PurgeReport {
  const all = (refused: boolean) =>
    store.write(() => {
      store.deferForeignKeys();
      const before = brokenReferences(store);
      const { contents, ...done } = purgeRows(store, choose(), "hand");
      const swept = sweepBlobs(store, Date.now(), contents);
      if (refused || before.size > 0) checkReferences(store, before);
      dropStale(store);
      return { ...done, ...swept };
    });
  let report: PurgeReport;
  try {
    report = all(false);
  } catch (error) {
    if ((error as { code?: unknown }).code !== "SQLITE_CONSTRAINT_FOREIGNKEY") throw error;
    report = all(true);
  }
  if (Object.keys(report.counts).length > 0 || report.blobs > 0) {
    try {
      afterPurge(store);
    } catch {
      // A full disk, or a busy database. What was chosen is gone all the same, and the room is given back another day.
    }
  }
  return report;
}

/** Deletes trashed records and what is in the trash under them, for good. */
export const purge = (store: Store, records: readonly TrashRef[]) => purgeChosen(store, () => records);

/** Empties the trash. */
export const purgeAll = (store: Store) => purgeChosen(store, () => roots(store).map((root) => root.record));

/** After the commit: the freed pages go back to the disk, and the hooks' index forgets the folders that went. */
export function afterPurge(store: Store): void {
  store.reclaim();
  refreshLinkIndex(store);
}

/** What a purge of `records`, or of every row of the trash, would take. Changes nothing. */
export function purgePreview(store: Store, records?: readonly TrashRef[]): PurgePreview {
  const all = roots(store).map((root) => root.record);
  const { chosen: whole, rows } = taken(store, records ?? all, "hand");
  const goes = (record: RecordRef) => rows.get(tableOfRecord(record))?.has(record.id) ?? false;
  const chosen = whole.filter((r) => r.kind === "import" || goes(r));
  const others = all.filter((r) => !chosen.some((c) => sameRef(c, r)));
  const projects = chosen.filter((r) => r.kind === "project").map((r) => projectContent(store, r.id));
  const imports = chosen.filter((r) => r.kind === "import").map((r) => undoneCounts(store, r.id, rows));
  const importCounts: TrashCounts = {};
  for (const counts of imports) {
    for (const [kind, n] of Object.entries(counts) as [keyof TrashCounts, number][]) {
      importCounts[kind] = (importCounts[kind] ?? 0) + n;
    }
  }
  return {
    chosen,
    separate: others.reduce(
      (n, r) => n + (r.kind === "import" ? totalOf(undoneCounts(store, r.id, rows)) : goes(r) ? 1 : 0),
      0,
    ),
    projects: projects.length,
    topics: projects.reduce((n, p) => n + p.topics, 0),
    notes: projects.reduce((n, p) => n + p.notes, 0),
    imports: imports.length,
    importCounts,
  };
}

/** What a trashed project's row counts: the topics and notes in the trash under it. */
export function projectContent(store: Store, projectId: number): { topics: number; notes: number } {
  return store.get(
    `SELECT (SELECT count(*) FROM topics WHERE project_id = ? AND deleted_at IS NOT NULL) AS topics,
            (SELECT count(*) FROM notes WHERE project_id = ? AND deleted_at IS NOT NULL) AS notes`,
    projectId,
    projectId,
  ) as { topics: number; notes: number };
}
