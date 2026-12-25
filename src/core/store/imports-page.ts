/** Imports by Claude Code as the app shows them (ADR 0020, 5): the list, the notice of a project, what each one wrote. */
import { clampPage, type Import, type ImportKind, type Page, type PageRequest, type RecordRef } from "../model.ts";
import { type ImportTrash, importInTrash, importItems, importRecord, imports } from "./imports.ts";
import { blockedBy, type UndoBlocked } from "./imports-undo.ts";
import type { Store } from "./store.ts";
import { isTrashed, labelOf } from "./trash-rows.ts";

export interface ListedImport extends Import {
  /** Also when the project is in the trash. */
  projectTitle: string;
  /** Null: it can be undone. */
  blocked: UndoBlocked | null;
  /** What became of the records of an undone one. */
  trash: ImportTrash;
}

const listed = (store: Store, one: Import): ListedImport => ({
  ...one,
  projectTitle: labelOf(store, { kind: "project", id: one.projectId }) ?? "",
  blocked: blockedBy(store, one),
  trash: importInTrash(store, one.id),
});

/** Every one, newest first. */
export const importList = (store: Store): ListedImport[] => imports(store, null).map((one) => listed(store, one));

/** How many there are, for what is shown only once there is one. */
export const importTotal = (store: Store): number => store.value<number>("SELECT count(*) FROM imports") as number;

/** The newest import of a project that its page still has to tell of. */
export function importNotice(store: Store, projectId: number): ListedImport | null {
  const id = store.value<number>(
    `SELECT max(id) FROM imports WHERE project_id = ? AND undone_at IS NULL AND notice_closed_at IS NULL`,
    projectId,
  );
  return id == null ? null : listed(store, importRecord(store, id));
}

/** The newest import of a project not undone yet: the one that can be. */
export const importToUndo = (store: Store, projectId: number): number | null =>
  store.value<number>("SELECT max(id) FROM imports WHERE project_id = ? AND undone_at IS NULL", projectId) ?? null;

export interface ImportedRecord {
  record: RecordRef;
  kind: ImportKind;
  label: string;
  isNew: boolean;
  isTrashed: boolean;
}

/** What an import created, then what it changed; without what was deleted for good since. */
export function importedRecords(store: Store, id: number, page?: PageRequest): Page<ImportedRecord> {
  const { offset, limit } = clampPage(page);
  const all = importItems(store, id).filter(
    ({ action, record }) => action !== "adopted" && isTrashed(store, record) !== null,
  );
  const items = all.slice(offset, offset + limit).map(({ kind, record, action }) => ({
    ...{ record, kind, label: labelOf(store, record) ?? "" },
    ...{ isNew: action === "created", isTrashed: isTrashed(store, record) === true },
  }));
  return { items, total: all.length, offset };
}

/** By UUID, the imports that events name; one of another installation is left out. */
export function importNames(store: Store, uuids: readonly string[]): Record<string, number> {
  const rows = store.all<{ uuid: string; id: number }>(
    "SELECT uuid, id FROM imports WHERE uuid IN (SELECT value FROM json_each(?))",
    JSON.stringify(uuids),
  );
  return Object.fromEntries(rows.map(({ uuid, id }) => [uuid, id]));
}

/** By revision, the import that wrote it, for the history of a knowledge entry. */
export function revisionImports(store: Store, kbId: number): Record<number, number> {
  const rows = store.all<{ rev: number; id: number }>(
    `SELECT r.rev, p.import_id AS id FROM kb_revisions r
       JOIN import_items i ON i.record_id = r.entry_id AND i.kind IN ('memory', 'document')
       JOIN import_parts p ON p.import_id = i.import_id AND r.created_at BETWEEN p.started_at AND p.written_at
     WHERE r.entry_id = ? AND r.change = 'import'`,
    kbId,
  );
  return Object.fromEntries(rows.map(({ rev, id }) => [rev, id]));
}

/** Projects with an import that has not been shown, by the imports themselves. */
export const unseenImports = (store: Store): { id: number; projectId: number }[] =>
  store.all(
    `SELECT id, project_id AS projectId FROM imports
     WHERE undone_at IS NULL AND (seen_at IS NULL OR seen_at < written_at) ORDER BY id`,
  );

/** How many a project had since `from`, those undone left out. */
export const importsSince = (store: Store, projectId: number, from: number): number =>
  store.value<number>(
    "SELECT count(*) FROM imports WHERE project_id = ? AND undone_at IS NULL AND written_at >= ?",
    projectId,
    from,
  ) as number;
