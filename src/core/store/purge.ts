/**
 * Deleting from the trash for good (data.md 11, requests 25 and 30; ADR 0006):
 * the chosen trashed records and everything under them in one transaction,
 * then the references other rows hold to them, then the file contents that
 * nothing names any more. It cannot be undone and leaves no history. Only the
 * app calls it: there is no MCP tool and no agent command for it.
 */
import { invalid } from "../error.ts";
import { type RecordKind, type RecordRef, refId } from "../model.ts";
import { newUuid } from "../time.ts";
import { type Swept, sweepBlobs } from "./blobs.ts";
import { refreshLinkIndex } from "./folders.ts";
import type { Store } from "./store.ts";
import { dropStale } from "./trash-dates.ts";
import {
  ALL_KINDS,
  cascade,
  idList,
  isTrashed,
  KINDS,
  namedOutside,
  type Rows,
  roots,
  rowsUnder,
  tableOfRecord,
} from "./trash-rows.ts";

/** Rows deleted for good by kind, those under the chosen ones included; kinds with none are left out. */
export type Counts = Partial<Record<RecordKind, number>>;

/** Why a chosen record stayed: restored or gone meanwhile, something live is under it, or a contact still named. */
export type Kept = "notInTrash" | "holdsLive" | "named";

export interface PurgeReport extends Swept {
  counts: Counts;
  skipped: { record: RecordRef; why: Kept }[];
}

export interface PurgePreview {
  /** The chosen rows that would go. */
  chosen: RecordRef[];
  /** Other rows of the trash that would go with them, deleted separately under one of them. */
  separate: number;
  /** Chosen projects, and the topics and notes in the trash under them. */
  projects: number;
  topics: number;
  notes: number;
}

const IDS = "(SELECT value FROM json_each(?))";
const has = (rows: Rows, table: string) => (rows.get(table)?.size ?? 0) > 0;

function holdsLive(store: Store, record: RecordRef): boolean {
  return cascade(record).some(({ table, where, params }) =>
    store.get(`SELECT 1 FROM ${table} WHERE (${where}) AND deleted_at IS NULL LIMIT 1`, ...params),
  );
}

interface Taken {
  rows: Rows;
  skipped: PurgeReport["skipped"];
  /** Contacts of a purged project or epic that a record that stays names: they go to all projects. */
  lifted: number[];
}

/** What purging `records` takes, judged together. Changes nothing. */
function taken(store: Store, records: readonly RecordRef[]): Taken {
  const skipped: PurgeReport["skipped"] = [];
  const chosen = records.filter((record) => {
    const why = !isTrashed(store, record) ? "notInTrash" : holdsLive(store, record) ? "holdsLive" : null;
    if (why) skipped.push({ record, why });
    return !why;
  });
  const rows = rowsUnder(store, chosen);
  const contacts = rows.get("contacts") ?? new Set<number>();
  const lifted: number[] = [];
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
  }
  return { rows, skipped, lifted };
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
  projects: (id) => [`pagecommit.p${id}.*`, ...page(`P-${id}`)],
  epics: (id) => [`pagecommit.e${id}.*`, ...page(`E-${id}`)],
  topics: (id) => [`pagecommit.t${id}.*`, ...page(`T-${id}`)],
  folders: (id) => [`pagecommit.*.${id}`],
  entries: (id) => item("entry", id),
  questions: (id) => [...item("question", id), ...item("answer", id)],
  notes: (id) => item("note", id),
  contacts: (id) => [`draft.C-${id}.*`],
  kb_entries: (id) => [`draft.K-${id}.*`],
};
/** What was being typed on it, on whatever page. */
const item = (kind: string, id: number) => [`draft.*.${kind}_${id}`, `draft.*.${kind}_${id}.*`];
/** Ids are used again: a new topic must not resume the conversation of the one that had its id. */
const page = (route: string) => [
  `draft.${route}.*`,
  `browser.addresses.${route}`,
  `chat.instances.${route}`,
  `terminal.conversation.${route}`,
  // With the other agents.
  `terminal.conversation.*.${route}`,
];

/**
 * Removes `records` and everything trashed under them, inside the caller's
 * transaction with deferred keys. File contents, dates, search index and
 * links are the caller's, once for all its records.
 */
function purgeRows(store: Store, records: readonly RecordRef[]): Pick<PurgeReport, "counts" | "skipped"> {
  const { rows, skipped, lifted } = taken(store, records);
  for (const id of lifted) {
    // A delete of its own from now on, so no other record's restore brings it back.
    store.run(
      "UPDATE contacts SET project_id = NULL, epic_id = NULL, deleted_batch = ? WHERE id = ?",
      newUuid(Date.now()),
      id,
    );
  }
  for (const [table, column, target] of REFERENCES) {
    if (has(rows, target)) {
      store.run(`UPDATE ${table} SET ${column} = NULL WHERE ${column} IN ${IDS}`, idList(rows, target));
    }
  }
  for (const [table, condition, target] of DEPENDENTS) {
    if (has(rows, target)) store.run(`DELETE FROM ${table} WHERE ${condition} IN ${IDS}`, idList(rows, target));
  }
  for (const [table, globs] of Object.entries(LOCAL)) {
    for (const glob of [...(rows.get(table) ?? [])].flatMap(globs)) {
      store.run("DELETE FROM meta WHERE key GLOB ?", `local.${glob}`);
    }
  }
  const counts: Counts = {};
  for (const kind of ALL_KINDS) {
    const { table } = KINDS[kind];
    if (!has(rows, table)) continue;
    counts[kind] = store.run(
      `DELETE FROM ${table} WHERE id IN ${IDS} AND deleted_at IS NOT NULL`,
      idList(rows, table),
    ).changes;
  }
  return { counts, skipped };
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
  records: readonly RecordRef[],
): { counts: Counts; failed: { record: RecordRef; why: string }[] } {
  if (records.length === 0) return { counts: {}, failed: [] };
  const before = brokenReferences(store);
  const all = (checkEach: boolean) => {
    const counts: Counts = {};
    const failed: { record: RecordRef; why: string }[] = [];
    for (const record of records) {
      try {
        const one = store.write(() => {
          const done = purgeRows(store, [record]);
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

function purgeChosen(store: Store, choose: () => readonly RecordRef[]): PurgeReport {
  const report = store.write(() => {
    store.deferForeignKeys();
    const before = brokenReferences(store);
    const done = purgeRows(store, choose());
    const swept = sweepBlobs(store, Date.now());
    checkReferences(store, before);
    dropStale(store);
    return { ...done, ...swept };
  });
  if (Object.keys(report.counts).length > 0 || report.blobs > 0) afterPurge(store);
  return report;
}

/** Deletes trashed records and what is in the trash under them, for good. */
export const purge = (store: Store, records: readonly RecordRef[]) => purgeChosen(store, () => records);

/** Empties the trash. */
export const purgeAll = (store: Store) => purgeChosen(store, () => roots(store).map((root) => root.record));

/** After the commit: the freed pages go back to the disk, and the hooks' index forgets the folders that went. */
export function afterPurge(store: Store): void {
  store.reclaim();
  refreshLinkIndex(store);
}

/** What a purge of `records`, or of every row of the trash, would take. Changes nothing. */
export function purgePreview(store: Store, records?: readonly RecordRef[]): PurgePreview {
  const all = roots(store).map((root) => root.record);
  const { rows } = taken(store, records ?? all);
  const goes = (record: RecordRef) => rows.get(tableOfRecord(record))?.has(record.id) ?? false;
  const chosen = (records ?? all).filter(goes);
  const ids = new Set(chosen.map(refId));
  const projects = chosen.filter((r) => r.kind === "project").map((r) => projectContent(store, r.id));
  return {
    chosen,
    separate: all.filter((r) => goes(r) && !ids.has(refId(r))).length,
    projects: projects.length,
    topics: projects.reduce((n, p) => n + p.topics, 0),
    notes: projects.reduce((n, p) => n + p.notes, 0),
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
