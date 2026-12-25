/**
 * Imports by Claude Code (ADR 0020, sections 3 and 5; data.md request 29):
 * the batches, the keys they bound and what each value was before, which is
 * what an undo needs. All of it is local: none of these tables is exported.
 * The write is in `imports-write.ts`, the undo in `imports-undo.ts`, the way
 * back in `imports-restore.ts`.
 */
import { createHash } from "node:crypto";
import { ifThere, invalid, notFound } from "../error.ts";
import {
  type ContactRef,
  IMPORT_KINDS,
  type Import,
  type ImportKind,
  type ImportPart,
  importId,
  type Owner,
  type RecordRef,
  recordOfImport,
} from "../model.ts";
import { MS_PER_DAY } from "../time.ts";
import { person } from "./imports-people.ts";
import { entry as knowledge } from "./kb.ts";
import { note } from "./notes.ts";
import { contact, contactAny } from "./people.ts";
import { question } from "./questions.ts";
import { epic, project, topic } from "./records.ts";
import type { SqlValue, Store } from "./store.ts";
import { entry } from "./timeline.ts";
import { isTrashed, tableOfRecord } from "./trash-rows.ts";

export const MAX_IMPORT_PARTS = 40;
/** How long after its first write an import takes another part. */
export const PART_WINDOW_MS = MS_PER_DAY;
/** Longest source of a part, in characters. */
export const SOURCE_MAX = 80;

/** What an import writes of a record. */
const FIELDS = [
  "title",
  "description",
  "state",
  "status",
  /** Of a topic: no outline writes it, it says that someone ranked the topic since. */
  "priority",
  "due",
  "report",
  "asked",
  "summary",
  "body",
  /** Of a question, a note or an entry. */
  "text",
  /** Of an entry. */
  "type",
  "job",
  "company",
  /** A knowledge entry's state: `live`, or `superseded:<uuid>` by this import. */
  "live",
  /** When and by whom the person of `report` was told (`<ms> <author>`, or empty): a new person resets it. */
  "reported",
  /** The repository file a `file:` key names and its version (`FileVersion`): an update reads it again. */
  "file",
  /** When and by whom a text was verified (`<ms> <author>`): it goes with the body, and never counts on its own. */
  "verified",
] as const;
export type Field = (typeof FIELDS)[number];
export const isField = (name: string): name is Field => (FIELDS as readonly string[]).includes(name);

/** The values of a record. A person is named by UUID, nobody by an empty text. */
export type Values = Partial<Record<Field, string>>;

/** What a value is remembered by. */
export const fieldHash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);

/** A field as an import changed it. */
export interface Known {
  /** The value before; absent for a record the import created. */
  old?: string;
  /**
   * The hash of the value it wrote; empty once the value is not the import's
   * any more: an undo put back the one before, or found another.
   */
  wrote: string;
  /** The hash the key held before; absent when it held none. */
  was?: string;
}
export type KnownFields = Partial<Record<Field, Known>>;

export type ImportAction = "created" | "updated" | "adopted" | "superseded";
const ACTIONS: readonly ImportAction[] = ["created", "updated", "adopted", "superseded"];

/** An entry's source file, as an undo puts it back. */
export interface FileVersion {
  /** The folder's UUID. */
  folder: string;
  path: string;
  /** Whether the entry names the file at all. */
  linked: boolean;
  blob: string | null;
}

export const isKnowledge = (kind: ImportKind) => kind === "memory" || kind === "document";

// ---- the imports ----

interface ImportRow extends Omit<Import, "createdProject" | "keepMemory" | "settings" | "parts"> {
  createdProject: number;
  keepMemory: number;
  settings: string;
}
type PartRow = Omit<ImportPart, "created" | "updated"> & { created: string; updated: string };

function select(store: Store, where: string, ...params: SqlValue[]): Import[] {
  return store
    .all<ImportRow>(
      `SELECT id, uuid, project_id AS projectId, author, created_at AS createdAt, written_at AS writtenAt,
              created_project AS createdProject, folder_id AS folderId, folder_path AS folderPath,
              keep_memory AS keepMemory, settings, seen_at AS seenAt, notice_closed_at AS noticeClosedAt,
              undone_at AS undoneAt, undone_by AS undoneBy
       FROM imports WHERE ${where} ORDER BY id DESC`,
      ...params,
    )
    .map((row) => ({
      ...row,
      createdProject: row.createdProject !== 0,
      keepMemory: row.keepMemory !== 0,
      settings: JSON.parse(row.settings),
      parts: store
        .all<PartRow>(
          `SELECT part, session, source, written_at AS writtenAt, created, updated, kept
           FROM import_parts WHERE import_id = ? ORDER BY part`,
          row.id,
        )
        .map((part) => ({ ...part, created: JSON.parse(part.created), updated: JSON.parse(part.updated) })),
    }));
}

/** Newest first, of one project or of all. */
export const imports = (store: Store, projectId: number | null): Import[] =>
  projectId === null ? select(store, "TRUE") : select(store, "project_id = ?", projectId);

export function importRecord(store: Store, id: number): Import {
  const [found] = select(store, "id = ?", id);
  if (!found) throw notFound(importId(id));
  return found;
}

/** The import a timeline event names; null for one of another installation. */
export const importByUuid = (store: Store, uuid: string): number | null =>
  store.value<number>("SELECT id FROM imports WHERE uuid = ?", uuid) ?? null;

export interface ImportItem {
  kind: ImportKind;
  record: RecordRef;
  part: number;
  action: ImportAction;
  /** The source's own key; null for one that Acta derived. */
  key: string | null;
}

/** What an import wrote ("Show records"): what it created first, by kind. */
export function importItems(store: Store, id: number): ImportItem[] {
  return store
    .all<{ kind: ImportKind; record: number; part: number; action: ImportAction; key: string | null }>(
      `SELECT kind, record_id AS record, part, action, CASE WHEN derived THEN NULL ELSE key END AS key
       FROM import_items WHERE import_id = ?`,
      id,
    )
    .map(({ record, ...item }) => ({
      ...item,
      // One merged into another and deleted for good is that one.
      record: recordOfImport(item.kind, record < 0 ? person(store, record) : record),
    }))
    .sort(
      (a, b) =>
        ACTIONS.indexOf(a.action) - ACTIONS.indexOf(b.action) ||
        IMPORT_KINDS.indexOf(a.kind) - IMPORT_KINDS.indexOf(b.kind) ||
        a.record.id - b.record.id,
    );
}

/** Where a record came from. */
export interface ImportOrigin {
  importId: number;
  source: string;
  key: string | null;
}

/** The import that created a record, if one did. */
export function importOrigin(store: Store, record: RecordRef): ImportOrigin | null {
  return (
    store.get<ImportOrigin>(
      `SELECT i.import_id AS importId, p.source, CASE WHEN i.derived THEN NULL ELSE i.key END AS key
       FROM import_items i JOIN import_parts p ON p.import_id = i.import_id AND p.part = i.part
       WHERE i.kind IN (?, ?) AND i.record_id = ? AND i.action = 'created' ORDER BY i.import_id LIMIT 1`,
      ...(record.kind === "kb" ? ["memory", "document"] : [record.kind, record.kind]),
      record.id,
    ) ?? null
  );
}

// ---- keys ----

/** The live binding of a key. */
export interface ImportKey {
  key: string;
  derived: boolean;
  kind: ImportKind;
  /** The record it stands for: of a merged contact, the one it became. */
  id: number;
  /** The record it was bound to. */
  bound: number;
  importId: number;
  /** What the derived keys under it are made from, when not `key`. */
  base: string | null;
  /** The hash of each field as the last import wrote it. */
  fields: Partial<Record<Field, string>>;
}

export const importKeys = (store: Store, projectId: number): ImportKey[] =>
  store
    .all<Omit<ImportKey, "derived" | "id" | "fields"> & { derived: number; fields: string }>(
      `SELECT key, derived, kind, record_id AS bound, import_id AS importId, base, fields
       FROM import_keys WHERE project_id = ? ORDER BY kind, record_id`,
      projectId,
    )
    .map((row) => ({
      ...row,
      derived: row.derived !== 0,
      id: row.kind === "contact" ? person(store, row.bound) : row.bound,
      fields: JSON.parse(row.fields),
    }));

/** The hashes of the keys whose records were deleted for good: a later run does not bring them back. */
export const purgedKeys = (store: Store, projectId: number): Set<string> =>
  new Set(
    store
      .all<{ hash: string }>(
        "SELECT key_hash AS hash FROM import_purged WHERE project_id = ? AND waits_for = 0",
        projectId,
      )
      .map((row) => row.hash),
  );

// ---- values ----

/** What names a record in these tables whatever becomes of its id; empty when it does not exist. */
export const uuidOf = (store: Store, record: RecordRef): string =>
  store.value<string>(`SELECT uuid FROM ${tableOfRecord(record)} WHERE id = ?`, record.id) ?? "";

/** A record as a plan compares it. */
export interface Facts {
  /** 0 for a contact of all projects. */
  projectId: number;
  parent: Owner;
  values: Values;
  /** Settled by someone since (an answered question, a filed note, a superseded memory): nothing on it is rewritten. */
  locked: boolean;
}

/** Refused when the record is not live. */
export function factsOf(store: Store, kind: ImportKind, id: number): Facts {
  const who = (ref: ContactRef | null) => (ref ? contactAny(store, ref.id).uuid : "");
  const inProject = (projectId: number): Pick<Facts, "projectId" | "parent"> => ({
    projectId,
    parent: { level: "project", id: projectId },
  });
  switch (kind) {
    case "project": {
      const { title, description, dueOn } = project(store, id);
      return { ...inProject(id), locked: false, values: { title, description, due: dueOn ?? "" } };
    }
    case "epic": {
      const { projectId, title, description, state, dueOn, report } = epic(store, id);
      const values = { title, description, state, due: dueOn ?? "", report: who(report.to) };
      return { ...inProject(projectId), locked: false, values };
    }
    case "topic": {
      const { projectId, epicId, title, description, state, status, priority, dueOn, report } = topic(store, id);
      return {
        projectId,
        parent: epicId === null ? { level: "project", id: projectId } : { level: "epic", id: epicId },
        locked: false,
        values: {
          ...{ title, description, state, status, priority: priority ?? "" },
          ...{ due: dueOn ?? "", report: who(report.to) },
        },
      };
    }
    case "question": {
      const { projectId, owner, text, askedTo, expectedOn, status } = question(store, id);
      const values = { text, asked: who(askedTo), due: expectedOn ?? "" };
      return { projectId, parent: owner, locked: status !== "open", values };
    }
    case "note": {
      const { projectId, text, filedAt } = note(store, id);
      return { ...inProject(projectId), locked: filedAt !== null, values: { text } };
    }
    case "entry": {
      const { topicId, kind: type, text } = entry(store, id);
      const { projectId } = topic(store, topicId);
      return { projectId, parent: { level: "topic", id: topicId }, locked: false, values: { type, text } };
    }
    case "memory":
    case "document": {
      const { projectId, owner, title, summary, body, state } = knowledge(store, id);
      return { projectId, parent: owner, locked: state !== "live", values: { title, summary, body } };
    }
    case "contact": {
      const { level, name, jobTitle, company } = contact(store, id);
      // The details are the person's (ADR 0020, 9).
      return {
        ...inProject(level.projectId ?? 0),
        locked: true,
        values: { title: name, job: jobTitle ?? "", company: company ?? "" },
      };
    }
  }
}

/** The same, or null when it is not live. */
export const liveFacts = (store: Store, kind: ImportKind, id: number) => ifThere(() => factsOf(store, kind, id));

/** A live document of the project with exactly this body. */
export const documentWithBody = (store: Store, projectId: number, body: string, except: number | null) =>
  store.value<number>(
    `SELECT id FROM kb_entries WHERE project_id = ? AND kind = 'document' AND deleted_at IS NULL AND state = 'live'
       AND trim(body) = trim(?) AND id IS NOT ? ORDER BY id LIMIT 1`,
    projectId,
    body,
    except,
  ) ?? null;

export function reportedValue(store: Store, kind: ImportKind, id: number): string {
  if (kind !== "epic" && kind !== "topic") return "";
  const { at, by } = (kind === "epic" ? epic(store, id) : topic(store, id)).report;
  return at === null ? "" : `${at} ${by ?? ""}`.trim();
}

export function verifiedValue(store: Store, id: number): string {
  const { verifiedAt, verifiedBy } = knowledge(store, id);
  return `${verifiedAt} ${verifiedBy}`;
}

export function liveValue(store: Store, id: number): string {
  const { state, supersededBy } = knowledge(store, id);
  if (state !== "superseded" || supersededBy === null) return state;
  return `superseded:${uuidOf(store, { kind: "kb", id: supersededBy })}`;
}

/** What an entry says of one file, named by its folder's UUID and its path. */
export function fileValue(store: Store, id: number, { folder, path }: Pick<FileVersion, "folder" | "path">): string {
  const link = store.get<{ blob: string | null }>(
    `SELECT l.blob FROM kb_links l JOIN folders f ON f.id = l.folder_id
     WHERE l.entry_id = ? AND l.kind = 'file' AND f.uuid = ? AND l.target_text = ?`,
    id,
    folder,
    path,
  );
  return JSON.stringify({ folder, path, linked: link !== undefined, blob: link?.blob ?? null } satisfies FileVersion);
}

// ---- another part ----

/** The number of the part `id` would take now, from a session of `projectId`. Refused with the reason. */
export function nextPart(store: Store, id: number, projectId: number): number {
  const name = importId(id);
  const found = ifThere(() => importRecord(store, id));
  if (found?.projectId !== projectId) throw invalid(`no import ${name} in this project`);
  if (found.undoneAt !== null) throw invalid(`${name} was undone; start a new import`);
  if (Date.now() - found.createdAt > PART_WINDOW_MS) {
    throw invalid(`${name} is more than 24 hours old; start a new import`);
  }
  const newer = imports(store, projectId).filter((other) => other.id > id);
  // Undo goes newest first: a part joining an older import could rewrite what the newer one wrote.
  const live = newer.find((other) => other.undoneAt === null);
  if (live) throw invalid(`${importId(live.id)} is newer than ${name}; join that one or start a new import`);
  // Nor while a newer one waits in the trash: the part could take a key that
  // one needs back, and each would then refuse the other's restore.
  const waiting = newer.find((other) => isTrashed(store, { kind: "import", id: other.id }));
  if (waiting) {
    throw invalid(`${importId(waiting.id)} is newer, and undone but still in the trash; start a new import`);
  }
  const part = (found.parts.at(-1)?.part ?? 0) + 1;
  if (part > MAX_IMPORT_PARTS) throw invalid(`${name} has ${MAX_IMPORT_PARTS} parts, the limit; start a new import`);
  return part;
}

// ---- local markers ----

/** The import's dot goes. */
export const markImportSeen = (store: Store, id: number): boolean =>
  store.write(
    () =>
      store.run(
        "UPDATE imports SET seen_at = ? WHERE id = ? AND (seen_at IS NULL OR seen_at < written_at)",
        Date.now(),
        id,
      ).changes > 0,
  );

/** Closes the notice of an import and of the project's older ones. */
export const closeImportNotice = (store: Store, id: number): boolean =>
  store.write(
    () =>
      store.run(
        `UPDATE imports SET notice_closed_at = ? WHERE id <= ? AND notice_closed_at IS NULL
           AND project_id = (SELECT project_id FROM imports WHERE id = ?)`,
        Date.now(),
        id,
        id,
      ).changes > 0,
  );

/** What was added to the settings of the import's folder: after its commit, since a file cannot roll back. */
export function setImportSettings(store: Store, id: number, added: readonly string[]): void {
  store.write(() => store.run("UPDATE imports SET settings = ? WHERE id = ?", JSON.stringify(added), id));
}

/** What became of the records an undo put in the trash: they wait there, there were none, or they went for good. */
export type ImportTrash = "waiting" | "nothing" | "purged";

export function importInTrash(store: Store, id: number): ImportTrash {
  if (isTrashed(store, { kind: "import", id })) return "waiting";
  const purged = store.value("SELECT 1 FROM imports WHERE id = ? AND undone_at IS NOT NULL AND purged = 1", id);
  return purged === undefined ? "nothing" : "purged";
}
