/**
 * Merging a backup's records by UUID, and where they go (ADR 0006). A record
 * new here goes where the file says. Through "Into" (components-app.md 5) a
 * file of one project may go under another project: a new record goes there,
 * or into the project of the epic or topic it belongs to, and a record already
 * here is updated in place, never moved.
 */
import { invalid, notFound } from "../error.ts";
import { type Author, shortId } from "../model.ts";
import type { OwnerRow } from "../store/owners.ts";
import { projects } from "../store/records.ts";
import type { Store } from "../store/store.ts";
import type { ExportFile, XStamp } from "./format.ts";

/** What the merge does with one record of the file. */
export type Action =
  | { do: "insert" }
  | { do: "update"; id: number; deletedAt: number | null }
  /** The one here is as new, or newer. */
  | { do: "skip"; id: number };

export function decide(store: Store, table: string, stamp: XStamp): Action {
  const here = store.get<{ id: number; updatedAt: number; deletedAt: number | null }>(
    `SELECT id, updated_at AS updatedAt, deleted_at AS deletedAt FROM ${table} WHERE uuid = ?`,
    stamp.uuid,
  );
  if (!here) return { do: "insert" };
  return stamp.updated_at > here.updatedAt
    ? { do: "update", id: here.id, deletedAt: here.deletedAt }
    : { do: "skip", id: here.id };
}

/** An import never puts a live record in the trash. */
export function mergedDeleted(
  local: { deletedAt: number | null },
  stamp: XStamp,
): { at: number | null; by: Author | null } {
  return local.deletedAt === null ? { at: null, by: null } : { at: stamp.deleted_at, by: stamp.deleted_by };
}

export interface ImportCounts {
  created: number;
  updated: number;
  skipped: number;
}

export const noCounts = (): ImportCounts => ({ created: 0, updated: 0, skipped: 0 });

export function count(counts: ImportCounts, action: Action): void {
  counts[action.do === "insert" ? "created" : action.do === "update" ? "updated" : "skipped"]++;
}

export const findId = (store: Store, table: string, uuid: string | null): number | null =>
  uuid === null ? null : (store.value<number>(`SELECT id FROM ${table} WHERE uuid = ?`, uuid) ?? null);

/** The local id of a record the file names, which must be here by now. */
export function localId(store: Store, table: string, uuid: string): number {
  const id = findId(store, table, uuid);
  if (id === null) throw invalid(`the backup names a record of ${table} it does not hold`);
  return id;
}

export const optionalId = (store: Store, table: string, uuid: string | null): number | null =>
  uuid === null ? null : localId(store, table, uuid);

/** Under the file's own project, created when it is not here, or under a live project of this database. */
export type ImportInto = "own" | { projectId: number };

/** The project of a handover or of a backup of one project; null for a backup of everything. */
const onlyProject = (file: ExportFile) =>
  file.project !== null && file.projects.length === 1 && file.projects[0]?.uuid === file.project
    ? file.projects[0]
    : null;

type Names = { project: string; epic: string | null; topic: string | null };

export class Placing {
  /** Through "Into": what is already here stays where it is. */
  readonly inPlace: boolean;
  /** The file's project, and the one chosen instead: the file's own is then not written. */
  readonly chosen: { uuid: string; id: number } | null;
  readonly #store: Store;

  constructor(store: Store, file: ExportFile, into: ImportInto | null) {
    this.#store = store;
    this.inPlace = into !== null;
    const own = onlyProject(file);
    if (into !== null && !own) throw invalid("the backup does not hold exactly one project");
    if (into === null || into === "own") {
      this.chosen = null;
      return;
    }
    const uuid = store.value<string>("SELECT uuid FROM projects WHERE id = ? AND deleted_at IS NULL", into.projectId);
    if (uuid === undefined) throw notFound(shortId("project", into.projectId));
    this.chosen = own && own.uuid !== uuid ? { uuid: own.uuid, id: into.projectId } : null;
  }

  /** The local project that the file's project `uuid` stands for. */
  project(uuid: string): number {
    return this.chosen?.uuid === uuid ? this.chosen.id : localId(this.#store, "projects", uuid);
  }

  /** The project of the topic, else of the epic. */
  projectAbove(epicId: number | null, topicId: number | null): number | null {
    const [table, id] = topicId === null ? ["epics", epicId] : ["topics", topicId];
    if (id === null) return null;
    return this.#store.value<number>(`SELECT project_id FROM ${table} WHERE id = ?`, id) ?? null;
  }

  /** The owner of a row of `table`, which has project, epic and topic columns. */
  owner(table: string, action: Action, names: Names): OwnerRow {
    const kept = this.#kept<OwnerRow>(table, action, "project_id AS projectId, epic_id AS epicId, topic_id AS topicId");
    if (kept) return kept;
    const topicId = optionalId(this.#store, "topics", names.topic);
    const epicId = optionalId(this.#store, "epics", names.epic);
    const above = this.inPlace ? this.projectAbove(epicId, topicId) : null;
    return { projectId: above ?? this.project(names.project), epicId, topicId };
  }

  /** The level of a contact or a vault entry: an epic, a project, or every project. */
  level(
    table: string,
    action: Action,
    { project, epic }: { project: string | null; epic: string | null },
  ): { projectId: number | null; epicId: number | null } {
    type Level = { projectId: number | null; epicId: number | null };
    const kept = this.#kept<Level>(table, action, "project_id AS projectId, epic_id AS epicId");
    if (kept) return kept;
    if (project === null) return { projectId: null, epicId: null };
    const epicId = optionalId(this.#store, "epics", epic);
    const above = this.inPlace ? this.projectAbove(epicId, null) : null;
    return { projectId: above ?? this.project(project), epicId };
  }

  /** Its own position when it stays in place, else the file's. */
  position(table: string, action: Action, filed: number): number {
    return this.#kept<{ position: number }>(table, action, "position")?.position ?? filed;
  }

  /**
   * What to add to the file's position of a row that is new at the chosen
   * project's own level: it goes after what that level (`rows`) holds.
   */
  after(table: string, rows = "TRUE"): number {
    if (!this.chosen) return 0;
    return (
      this.#store.value<number>(
        `SELECT coalesce(max(position) + 1, 0) FROM ${table} WHERE project_id = ? AND ${rows}`,
        this.chosen.id,
      ) ?? 0
    );
  }

  #kept<Row>(table: string, action: Action, columns: string): Row | undefined {
    if (!this.inPlace || action.do !== "update") return undefined;
    return this.#store.get<Row>(`SELECT ${columns} FROM ${table} WHERE id = ?`, action.id);
  }
}

/** What the preview's "Into" row offers. */
export interface ImportPlaces {
  /** The file's project: its title here when it is here, else the file's. */
  ownTitle: string;
  /** That project, when it is here and not in the trash. */
  ownId: number | null;
  /** Every other live project, in the tree's order. */
  others: { id: number; title: string }[];
  /** The project that already holds the most of the file's epics and topics, else the file's own. */
  suggested: ImportInto;
}

/** Null when the file does not hold exactly one project. */
export function importPlaces(store: Store, file: ExportFile): ImportPlaces | null {
  const own = onlyProject(file);
  if (!own) return null;
  const held = new Map<number, number>();
  for (const table of ["epics", "topics"] as const) {
    for (const { uuid } of file[table]) {
      const at = store.value<number>(`SELECT project_id FROM ${table} WHERE uuid = ? AND deleted_at IS NULL`, uuid);
      if (at !== undefined) held.set(at, (held.get(at) ?? 0) + 1);
    }
  }
  const ownId = store.value<number>("SELECT id FROM projects WHERE uuid = ? AND deleted_at IS NULL", own.uuid) ?? null;
  const live = projects(store);
  const others = live.filter(({ id }) => id !== ownId).map(({ id, title }) => ({ id, title }));
  // As many in two projects: the file's own first, then the tree's order.
  let most = held.get(ownId ?? 0) ?? 0;
  let suggested: ImportInto = "own";
  for (const { id } of others) {
    const n = held.get(id) ?? 0;
    if (n > most) {
      most = n;
      suggested = { projectId: id };
    }
  }
  return { ownTitle: live.find(({ id }) => id === ownId)?.title ?? own.title, ownId, others, suggested };
}

/** What became of the file's vault (ADR 0018, 9). */
export type VaultImport =
  | { kind: "none" }
  /** Left out: Claude Code never brings a vault, a key or an access policy in. */
  | { kind: "skipped" }
  /** There was no vault here: the file's is now this one. */
  | { kind: "adopted" }
  | { kind: "same" }
  /** Another vault: `waiting` entries need that backup's passphrase or that vault's own key. */
  | { kind: "other"; waiting: number };

export interface ImportReport {
  projects: ImportCounts;
  epics: ImportCounts;
  topics: ImportCounts;
  entries: ImportCounts;
  notes: ImportCounts;
  knowledge: ImportCounts;
  revisions: ImportCounts;
  folders: ImportCounts;
  questions: ImportCounts;
  contacts: ImportCounts;
  attachments: ImportCounts;
  transcripts: ImportCounts;
  vaultEntries: ImportCounts;
  /** New folders left out because their path could name another computer (`isProbeSafe`). */
  foldersRefused: number;
  /** Contacts widened so that every imported reference stays in scope. */
  lifted: number;
  /** Trashed containers brought back because the file left something live under them. */
  revived: number;
  vault: VaultImport;
  /** Entries that the file, or this vault, shares with agents and that no longer are: only the person shares one. */
  vaultUnshared: number;
  /** Attached files whose content is neither in the backup nor here: left out. */
  filesMissing: string[];
}

export const emptyReport = (): ImportReport => ({
  projects: noCounts(),
  epics: noCounts(),
  topics: noCounts(),
  entries: noCounts(),
  notes: noCounts(),
  knowledge: noCounts(),
  revisions: noCounts(),
  folders: noCounts(),
  questions: noCounts(),
  contacts: noCounts(),
  attachments: noCounts(),
  transcripts: noCounts(),
  vaultEntries: noCounts(),
  foldersRefused: 0,
  lifted: 0,
  revived: 0,
  vault: { kind: "none" },
  vaultUnshared: 0,
  filesMissing: [],
});
