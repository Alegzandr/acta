/**
 * Merging a backup into the database (ADR 0006), by UUID, in one transaction.
 *
 * - The newer version of a record wins. A live record never goes to the trash.
 * - What only the person here decides is not taken from a file: commit
 *   settings (ADR 0011), which vault entries agents may use (ADR 0018), the
 *   profile when there is one, and a pointer of this
 *   computer (active folder, context folder) that the file does not have.
 * - A folder path that could name another computer is refused (`isProbeSafe`).
 * - Claude Code's import sets nothing that only the person sets.
 */
import { invalid } from "../error.ts";
import { cleanName } from "../files.ts";
import { isProbeSafe, same } from "../folder-path.ts";
import { type Author, FOLDER_ICONS, isAgent, type RecordRef } from "../model.ts";
import { currentOs } from "../paths.ts";
import { blobId, hashOf, MAX_FILE_BYTES, putBlob } from "../store/blobs.ts";
import { folders, forgetIdentity, refreshLinkIndex } from "../store/folders.ts";
import { knownSource } from "../store/kb-links.ts";
import { type OwnerRow, ownerOf } from "../store/owners.ts";
import { contactName, followMerges, liftOutOfScope, profile, repointMerged, setProfile } from "../store/people.ts";
import { seenOnImport } from "../store/seen.ts";
import type { SqlValue, Store } from "../store/store.ts";
import { reviveAbove, trashedContainers } from "../store/trash.ts";
import { mergeVault } from "../store/vault-exchange.ts";
import { personKey } from "../text.ts";
import { newUuid } from "../time.ts";
import { type ImportChanges, readBefore } from "./changes.ts";
import {
  checkHeader,
  type ExportFile,
  RECORD_KIND,
  RECORDS,
  type Shape,
  TABLE,
  type X,
  XKINDS,
  type XKind,
  type XReport,
  type XStamp,
} from "./format.ts";
import { namer, TEXT_KINDS, TEXTS } from "./named.ts";
import {
  type Action,
  count,
  decide,
  emptyReport,
  findId,
  type ImportCounts,
  type ImportInto,
  type ImportReport,
  localId,
  mergedDeleted,
  optionalId,
  Placing,
} from "./place.ts";

export interface ImportOptions {
  /** Where a file of one project goes; without it records go where the file puts them. */
  into?: ImportInto | undefined;
  author?: Author | undefined;
  /** False when the caller took it. */
  snapshot?: boolean | undefined;
}

/** Merges the file, after a snapshot. */
export function importFile(store: Store, file: ExportFile, options: ImportOptions = {}): ImportReport {
  checkHeader(file.format, file.version);
  store.checkWritable();
  if (options.snapshot !== false) store.snapshot("import");
  const report = store.write(() =>
    merge(store, file, options.author ?? "human", new Placing(store, file, options.into ?? null)),
  );
  refreshLinkIndex(store);
  return report;
}

export interface ImportPreview {
  report: ImportReport;
  changes: ImportChanges;
}

/** Those of the file's folders that may be looked for: never one whose path could name another computer. */
export const safeFolders = (file: ExportFile): string[] => file.folders.map(({ path }) => path).filter(isProbeSafe);

/** What `importFile` does in a store that does not exist yet: everything is new. */
export function reportIntoEmpty(file: ExportFile): ImportReport {
  const created = (n: number): ImportCounts => ({ created: n, updated: 0, skipped: 0 });
  const folders = safeFolders(file).length;
  return {
    ...emptyReport(),
    projects: created(file.projects.length),
    epics: created(file.epics.length),
    topics: created(file.topics.length),
    entries: created(file.entries.length),
    notes: created(file.notes.length),
    knowledge: created(file.knowledge.length),
    revisions: created(file.knowledge.reduce((n, { revisions }) => n + revisions.length, 0)),
    folders: created(folders),
    questions: created(file.questions.length),
    contacts: created(file.contacts.length),
    attachments: created(file.attachments.length),
    transcripts: created(file.transcripts.length),
    vaultEntries: created(file.vault?.entries.length ?? 0),
    foldersRefused: file.folders.length - folders,
    vault: { kind: file.vault ? "adopted" : "none" },
    vaultUnshared: file.vault?.entries.filter((x) => x.access.on && x.deleted_at === null).length ?? 0,
  };
}

/** What `importFile` would do. Nothing is kept. */
export function previewImport(store: Store, file: ExportFile, options: Omit<ImportOptions, "snapshot"> = {}) {
  checkHeader(file.format, file.version);
  return store.dryRun((): ImportPreview => {
    const place = new Placing(store, file, options.into ?? null);
    const changesSince = readBefore(store, toWrite(store, file, place));
    const report = merge(store, file, options.author ?? "human", place);
    return { report, changes: changesSince() };
  });
}

/** A record of the file that the merge creates or updates. */
export interface Written {
  kind: RecordRef["kind"];
  table: string;
  stamp: XStamp;
}

function toWrite(store: Store, file: ExportFile, place: Placing): Written[] {
  const all = XKINDS.flatMap((list): Written[] =>
    list === "projects" && place.chosen
      ? []
      : file[list].map((stamp) => ({ kind: RECORD_KIND[list], table: TABLE[list], stamp })),
  );
  const vault = file.vault?.entries.map((stamp) => ({ kind: "vaultEntry", table: "vault_entries", stamp }) as const);
  return [...all, ...(vault ?? [])].filter(({ table, stamp }) => decide(store, table, stamp).do !== "skip");
}

/** Those live after the merge with the file's version: not a file left out because its content is nowhere. */
const leftLive = (store: Store, written: Written[]): RecordRef[] =>
  written.flatMap(({ kind, table, stamp }) => {
    const id = store.value<number>(
      `SELECT id FROM ${table} WHERE uuid = ? AND updated_at = ? AND deleted_at IS NULL`,
      stamp.uuid,
      stamp.updated_at,
    );
    return id === undefined ? [] : [{ kind, id }];
  });

// ---- rows ----

type Values = Record<string, SqlValue>;

/** Written by `put`. */
const STAMP_FIELDS: ReadonlySet<string> = new Set([
  ...["uuid", "created_at", "created_by", "updated_at", "updated_by", "deleted_at", "deleted_by"],
]);
type Stamp = XStamp & { created_by?: Author };

/** The columns of a record that hold the file's value as it is: no reference, no list. */
function plain<K extends XKind>(kind: K, row: X<K>): Values {
  const values: Values = {};
  for (const [name, { column, ref, bool }] of Object.entries(RECORDS[kind] as Shape)) {
    const value = (row as Record<string, unknown>)[name] as SqlValue | boolean | undefined;
    if (ref || STAMP_FIELDS.has(name) || Array.isArray(value)) continue;
    values[column ?? name] = bool && value !== null ? Number(value) : (value as SqlValue);
  }
  return values;
}

/** Writes a record unless the one here is as new; `once` holds what is only written with a new one. */
function put(store: Store, table: string, action: Action, x: Stamp, values: Values, once: Values = {}): number | null {
  if (action.do === "skip") return null;
  const stamped: Values = { ...values, updated_at: x.updated_at, updated_by: x.updated_by };
  if (action.do === "insert") {
    const { uuid, created_at, deleted_at, deleted_by } = x;
    const row: Values = { ...stamped, ...once, uuid, created_at, deleted_at, deleted_by };
    if (x.created_by) row.created_by = x.created_by;
    const names = Object.keys(row);
    return store.run(
      `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
      ...Object.values(row),
    ).id;
  }
  const deleted = mergedDeleted(action, x);
  store.run(
    `UPDATE ${table} SET ${Object.keys(stamped).map((name) => `${name} = ?`)},
       deleted_batch = CASE WHEN deleted_at IS ? THEN deleted_batch END, deleted_at = ?, deleted_by = ? WHERE id = ?`,
    ...Object.values(stamped),
    ...[deleted.at, deleted.at, deleted.by, action.id],
  );
  return action.id;
}

/**
 * The contact a file names, or the one it was merged into. None when it is
 * nowhere: what is in the trash of a project may name a contact that has since
 * moved to another one, and so is not in a backup of the first alone.
 */
function contactId(store: Store, uuid: string | null): number | null {
  const id = findId(store, "contacts", uuid);
  return id === null ? null : followMerges(store, id);
}

/** The column of a contact, left out when the file's is nowhere: the one here stays. */
function contactColumn(store: Store, column: string, uuid: string | null): Values {
  const id = contactId(store, uuid);
  return uuid !== null && id === null ? {} : { [column]: id };
}

function reportColumns(store: Store, x: XReport): Values {
  const to = contactId(store, x.report_to);
  if (x.report_to !== null && to === null) return {};
  return {
    report_contact_id: to,
    reported_at: to === null ? null : x.reported_at,
    reported_by: to === null ? null : x.reported_by,
  };
}

/** Of a topic or of an epic, never of both. */
const ownerColumns = ({ projectId, epicId, topicId }: OwnerRow): Values => ({
  project_id: projectId,
  epic_id: topicId === null ? epicId : null,
  topic_id: topicId,
});

const OWN_LEVEL = "epic_id IS NULL AND topic_id IS NULL";
const isOwnLevel = ({ epicId, topicId }: OwnerRow) => epicId === null && topicId === null;

// ---- the merge ----

type Merge = {
  store: Store;
  file: ExportFile;
  author: Author;
  place: Placing;
  report: ImportReport;
  /** The folders here that stand for one of the file: attached to the same owner, at the same path. */
  standIns: Map<string, number>;
  /** The UUIDs of the revisions written. */
  newRevisions: string[];
};

const folderHere = ({ store, standIns }: Merge, uuid: string | null): number | null =>
  standIns.get(uuid ?? "") ?? findId(store, "folders", uuid);

function merge(store: Store, file: ExportFile, author: Author, place: Placing): ImportReport {
  const report = emptyReport();
  const m: Merge = { store, file, author, place, report, standIns: new Map(), newRevisions: [] };
  const written = toWrite(store, file, place);
  const trashed = trashedContainers(store);

  /** The projects, epics and topics written, by the active folder the file gives them. */
  const pointers: { table: string; id: number; folder: string }[] = [];
  const wrote = (table: string, id: number | null, { active_folder }: { active_folder: string | null }) => {
    if (id !== null && active_folder !== null) pointers.push({ table, id, folder: active_folder });
  };

  mergeProjects(m, wrote);
  const epicReports = mergeEpics(m, wrote);
  mergeContacts(m);
  // Contacts live in epics, and epics name contacts.
  for (const [id, x] of epicReports) {
    const { report_contact_id, reported_at, reported_by } = reportColumns(store, x);
    if (report_contact_id === undefined) continue;
    store.run(
      "UPDATE epics SET report_contact_id = ?, reported_at = ?, reported_by = ? WHERE id = ?",
      ...([report_contact_id, reported_at, reported_by] as SqlValue[]),
      id,
    );
  }
  mergeTopics(m, wrote);
  mergeEntries(m);
  const notes = mergeNotes(m);
  const sameVersion = file.knowledge.flatMap((x) => {
    const id = store.value<number>("SELECT id FROM kb_entries WHERE uuid = ? AND updated_at = ?", x.uuid, x.updated_at);
    return id === undefined ? [] : [{ x, id }];
  });
  const knowledge = mergeKnowledge(m);
  mergeFolders(m);
  mergeQuestions(m);
  for (const note of notes) nameQuestions(store, note);
  mergeAttachments(m, putContents(m));
  mergeTranscripts(m);
  // Once every record has its number here, and before a revision is looked for by its words.
  renameRecords(m, written);
  for (const x of file.knowledge) renumber(store, findId(store, "kb_entries", x.uuid) as number);
  if (file.vault) mergeVault(store, file.vault, author, place, report);

  // Before the contacts are widened: what comes back names contacts too.
  report.revived = reviveAbove(store, leftLive(store, written), trashed, author, Date.now());
  repointMerged(store);
  report.lifted = liftOutOfScope(store, author, Date.now()).length;

  const own = profile(store);
  if (file.profile && !own.name && !own.jobTitle) {
    setProfile(store, { name: file.profile.name, jobTitle: file.profile.job_title });
  }
  // Claude Code never chooses the active folder.
  for (const { table, id, folder } of isAgent(author) ? [] : pointers) {
    const folderId = folderHere(m, folder);
    if (folderId !== null) store.run(`UPDATE ${table} SET active_folder_id = ? WHERE id = ?`, folderId, id);
  }
  nameKnowledge(m, knowledge);
  mergeLinks(m, knowledge, sameVersion);
  mergePairs(m);
  return report;
}

/** The numbers in the texts just written become those that the same records have here. */
function renameRecords({ store, file, newRevisions }: Merge, written: Written[]): void {
  const here = namer(store, file);
  const isWritten = new Set(written.map(({ stamp }) => stamp.uuid));
  const write = (table: string, fields: readonly string[], row: { uuid: string }) => {
    const changed = fields.flatMap((field) => {
      const text = (row as unknown as Record<string, string | null>)[field] ?? "";
      const now = here(text);
      return now === text ? [] : [[field, now] as const];
    });
    if (changed.length === 0) return;
    const columns = changed.map(([field]) => `${field} = ?`);
    store.run(`UPDATE ${table} SET ${columns} WHERE uuid = ?`, ...changed.map(([, now]) => now), row.uuid);
  };
  for (const kind of TEXT_KINDS) {
    for (const x of file[kind]) if (isWritten.has(x.uuid)) write(TABLE[kind], TEXTS[kind], x);
  }
  const isNew = new Set(newRevisions);
  for (const { revisions } of file.knowledge) {
    for (const r of revisions) if (isNew.has(r.uuid)) write("kb_revisions", TEXTS.knowledge, r);
  }
}

type Wrote = (table: string, id: number | null, x: { active_folder: string | null }) => void;

function mergeProjects({ store, file, author, place, report }: Merge, wrote: Wrote): void {
  for (const x of file.projects) {
    if (place.chosen) {
      report.projects.skipped++;
      continue;
    }
    const action = decide(store, "projects", x);
    const position = place.position("projects", action, x.position);
    const { links: _, ...values } = plain("projects", x);
    // Those of a file that says nothing of them stay as they are here, and an agent sets none.
    if (x.web_links && !isAgent(author)) values.links = JSON.stringify(x.web_links);
    wrote("projects", put(store, "projects", action, x, { ...values, position }), x);
    // A handover leaves its links out, and the project it made is no older than the whole one that comes after it.
    let brought = 0;
    if (action.do === "skip" && values.links && values.links !== "[]") {
      brought = store.run(
        "UPDATE projects SET links = ? WHERE id = ? AND links = '[]' AND updated_at = ?",
        ...[values.links, action.id, x.updated_at],
      ).changes;
    }
    if (brought > 0) report.projects.updated++;
    else count(report.projects, action);
  }
}

/** Returns whom each epic written is reported to. */
function mergeEpics({ store, file, place, report }: Merge, wrote: Wrote): [number, XReport][] {
  const after = place.after("epics");
  return file.epics.flatMap((x): [number, XReport][] => {
    const action = decide(store, "epics", x);
    count(report.epics, action);
    if (action.do === "skip") return [];
    const here = place.inPlace && action.do === "update" ? place.projectAbove(action.id, null) : null;
    const projectId = here ?? place.project(x.project);
    const position = place.position("epics", action, x.position + after);
    const id = put(store, "epics", action, x, { ...plain("epics", x), project_id: projectId, position });
    wrote("epics", id, x);
    return id === null ? [] : [[id, x]];
  });
}

/** A merge does not make the merged contact newer: an edit made elsewhere before it does not undo it. */
function decideContact(store: Store, x: X<"contacts">): Action {
  const action = decide(store, "contacts", x);
  if (action.do !== "update" || action.deletedAt === null || x.merged_into !== null) return action;
  const merged = store.value("SELECT 1 FROM contacts WHERE id = ? AND merged_into IS NOT NULL", action.id);
  return merged && x.updated_at < action.deletedAt ? { do: "skip", id: action.id } : action;
}

function mergeContacts({ store, file, author, place, report }: Merge): void {
  for (const x of file.contacts) {
    const action = decideContact(store, x);
    count(report.contacts, action);
    if (action.do === "skip") continue;
    const { projectId, epicId } = place.level("contacts", action, x);
    const name = contactName(x.name);
    const { email, ...others } = plain("contacts", x);
    const details: Values = { ...others, name, name_key: personKey(name) };
    // An earlier Acta knows of none: the one here stays.
    if (email != null) details.email = email;
    const values: Values = { project_id: projectId, epic_id: epicId };
    if (action.do === "update" && epicId === null) {
      // A handover leaves out the epic: the one here stays.
      const here = store.get<{ projectId: number | null; epicId: number | null }>(
        "SELECT project_id AS projectId, epic_id AS epicId FROM contacts WHERE id = ?",
        action.id,
      );
      if (here?.projectId === projectId) values.epic_id = here.epicId;
    }
    // A name and its details are the person's, and a file cannot pass what
    // an agent brings in for theirs.
    const byAgent = isAgent(author);
    const id = byAgent
      ? put(store, "contacts", action, { ...x, created_by: author, updated_by: author }, values, details)
      : put(store, "contacts", action, x, { ...values, ...details });
    if (id === null) continue;
    seenOnImport(store, "contact", id, x.updated_at);
    // Separated on the other computer: before anything the file says of this contact is given to the other one.
    if (x.merged_into === null) store.run("UPDATE contacts SET merged_into = NULL WHERE id = ?", id);
  }
  // A merge does not make the merged contact newer; one separated here since
  // is. It leaves the lists as it did there: its uses go to the other one.
  for (const { uuid, updated_at, merged_into, deleted_at, deleted_by } of file.contacts) {
    const into = findId(store, "contacts", merged_into);
    if (into === null) continue;
    store.run(
      `UPDATE contacts SET merged_into = ?, deleted_by = CASE WHEN deleted_at IS NULL THEN ? ELSE deleted_by END,
         deleted_at = coalesce(deleted_at, ?) WHERE uuid = ? AND updated_at <= ?`,
      ...[into, deleted_by, deleted_at, uuid, updated_at],
    );
  }
}

function mergeTopics({ store, file, place, report }: Merge, wrote: Wrote): void {
  const after = place.after("topics", "epic_id IS NULL");
  for (const x of file.topics) {
    const action = decide(store, "topics", x);
    count(report.topics, action);
    if (action.do === "skip") continue;
    const { projectId, epicId } = place.level("topics", action, x);
    const position = place.position("topics", action, x.position + (epicId === null ? after : 0));
    const { priority, ...values } = plain("topics", x);
    const id = put(store, "topics", action, x, {
      ...values,
      ...(priority !== undefined && { priority }),
      ...reportColumns(store, x),
      ...{ project_id: projectId, epic_id: epicId, position },
    });
    wrote("topics", id, x);
    if (id !== null) seenOnImport(store, "topic", id, x.updated_at);
  }
}

function mergeEntries({ store, file, report }: Merge): void {
  for (const x of file.entries) {
    const action = decide(store, "entries", x);
    count(report.entries, action);
    if (action.do === "skip") continue;
    const topicId = localId(store, "topics", x.topic);
    // Both installations may have written `T-42#15`: the file's takes the next number.
    const next =
      action.do === "insert" && x.seq !== null
        ? store.value<number>(
            `SELECT CASE WHEN EXISTS (SELECT 1 FROM entries WHERE topic_id = ? AND seq = ?)
               THEN (SELECT max(seq) + 1 FROM entries WHERE topic_id = ?) ELSE ? END`,
            ...[topicId, x.seq, topicId, x.seq],
          )
        : null;
    const { text, kind, author, event, old_value, new_value } = x;
    const once = { topic_id: topicId, seq: next ?? null, author, event, old_value, new_value };
    put(store, "entries", action, x, { text, kind }, once);
    // The one event that changes: it names the other contact once two are merged, or come apart.
    if (action.do === "update" && (event === "report" || event === "reported")) {
      const sql = "UPDATE entries SET old_value = ?, new_value = ? WHERE id = ? AND event = ?";
      store.run(sql, old_value, new_value, action.id, event);
    }
  }
}

// ---- notes ----

interface NoteWritten {
  x: X<"notes">;
  id: number;
  /** Already filed here, through "Into": what it became stays too. */
  kept: boolean;
}

interface Filing {
  projectId: number;
  topicId: number | null;
  epicId: number | null;
  at: number | null;
  by: Author | null;
}

/** The project of a question that is here, or that the file brings. */
function questionProject({ store, file, place }: Merge, uuid: string | null): number | null {
  if (uuid === null) return null;
  const here = store.value<number>("SELECT project_id FROM questions WHERE uuid = ?", uuid);
  if (here !== undefined) return here;
  const question = file.questions.find((q) => q.uuid === uuid);
  return question ? place.owner("questions", { do: "insert" }, question).projectId : null;
}

/**
 * Where the note goes: as the file files it. A note here keeps its project;
 * through "Into" it keeps its filing too once it has one, and a note filed by
 * the file goes into the project of what it is filed in.
 */
function filing(m: Merge, action: Action, x: X<"notes">): Filing & { kept: boolean } {
  const { store, place } = m;
  const topicId = optionalId(store, "topics", x.filed_topic);
  const epicId = optionalId(store, "epics", x.filed_epic);
  const filed = { topicId, epicId, at: x.filed_at, by: x.filed_by, kept: false };
  const here =
    action.do === "update"
      ? store.get<Filing>(
          `SELECT project_id AS projectId, filed_topic_id AS topicId, filed_epic_id AS epicId, filed_at AS at,
                  filed_by AS by FROM notes WHERE id = ?`,
          action.id,
        )
      : undefined;
  if (!place.inPlace) return { ...filed, projectId: here?.projectId ?? place.project(x.project) };
  // Dismissed, or made a question: filed too.
  if (here && (here.at ?? here.topicId ?? here.epicId) !== null) return { ...here, kept: true };
  const above = place.projectAbove(epicId, topicId) ?? questionProject(m, x.filed_question);
  return { ...filed, projectId: above ?? here?.projectId ?? place.project(x.project) };
}

function mergeNotes(m: Merge): NoteWritten[] {
  const { store, file, report } = m;
  return file.notes.flatMap((x) => {
    const action = decide(store, "notes", x);
    count(report.notes, action);
    if (action.do === "skip") return [];
    const { projectId, topicId, epicId, at, by, kept } = filing(m, action, x);
    const values: Values = {
      ...{ text: x.text, project_id: projectId, filed_topic_id: topicId, filed_epic_id: epicId },
      ...{ filed_at: at, filed_by: by, ...contactColumn(store, "report_contact_id", x.report_to) },
    };
    const id = put(store, "notes", action, x, values, { author: x.author }) as number;
    // The entry it became is of the topic it is filed in.
    const entryId = findId(store, "entries", x.filed_entry);
    store.run(
      `UPDATE notes SET filed_entry_id = (SELECT id FROM entries WHERE id IN (?, notes.filed_entry_id)
         AND topic_id = notes.filed_topic_id ORDER BY id = ? DESC LIMIT 1) WHERE id = ?`,
      ...[entryId, entryId, id],
    );
    // Its files go with it, those in the trash too.
    store.run("UPDATE attachments SET project_id = ? WHERE note_id = ? AND project_id <> ?", projectId, id, projectId);
    return [{ x, id, kept }];
  });
}

/** Once the questions are in: the ones a note answers and became, of its own project. The one here stays when the file has none. */
function nameQuestions(store: Store, { x, id, kept }: NoteWritten): void {
  const named = { answers: x.answers, filed_question_id: kept ? null : x.filed_question };
  for (const [column, uuid] of Object.entries(named)) {
    const questionId = findId(store, "questions", uuid);
    store.run(
      `UPDATE notes SET ${column} = (SELECT id FROM questions WHERE id IN (?, notes.${column})
         AND project_id = notes.project_id ORDER BY id = ? DESC LIMIT 1) WHERE id = ?`,
      ...[questionId, questionId, id],
    );
  }
}

// ---- knowledge ----

type KnowledgeWritten = { x: X<"knowledge">; id: number };

function mergeKnowledge(m: Merge): KnowledgeWritten[] {
  const { store, file, place, report } = m;
  const written: KnowledgeWritten[] = [];
  for (const x of file.knowledge) {
    const action = decide(store, "kb_entries", x);
    count(report.knowledge, action);
    let id = action.do === "skip" ? action.id : 0;
    if (action.do !== "skip") {
      // The branch goes with its folder, in `nameKnowledge`.
      const { context_branch: _, ...values } = plain("knowledge", x);
      id = put(store, "kb_entries", action, x, {
        ...values,
        ...ownerColumns(place.owner("kb_entries", action, x)),
        ...{ verified_at: x.verified_at ?? x.updated_at, verified_by: x.verified_by ?? x.updated_by },
      }) as number;
      seenOnImport(store, "kb", id, x.updated_at);
      written.push({ x, id });
    }
    mergeRevisions(m, id, x);
  }
  return written;
}

const nextRev = (store: Store, id: number) =>
  (store.value<number>("SELECT coalesce(max(rev), 0) + 1 FROM kb_revisions WHERE entry_id = ?", id) as number) ?? 1;

/** Both histories are kept: a number already used here gives the file's revision the next one. */
function mergeRevisions({ store, report, newRevisions }: Merge, id: number, x: X<"knowledge">): void {
  for (const r of x.revisions) {
    if (findId(store, "kb_revisions", r.uuid) !== null) {
      report.revisions.skipped++;
      continue;
    }
    const taken = store.get("SELECT 1 FROM kb_revisions WHERE entry_id = ? AND rev = ?", id, r.rev);
    store.run(
      `INSERT INTO kb_revisions (uuid, entry_id, rev, title, summary, body, author, change, section, created_at, branch)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...[r.uuid, id, taken ? nextRev(store, id) : r.rev, r.title, r.summary, r.body, r.author, r.change],
      ...[r.section, r.created_at, r.branch],
    );
    newRevisions.push(r.uuid);
    report.revisions.created++;
  }
}

/** Once its texts name the records of here. */
function renumber(store: Store, id: number): void {
  // The entry's number is that of the revision it shows, added when the file's version is in none.
  const shown = store.value<number | null>(
    `SELECT max(r.rev) FROM kb_revisions r JOIN kb_entries k ON k.id = r.entry_id
     WHERE k.id = ? AND r.title = k.title AND r.summary = k.summary AND r.body = k.body`,
    id,
  );
  const rev = shown ?? nextRev(store, id);
  if (shown == null) {
    store.run(
      `INSERT INTO kb_revisions (uuid, entry_id, rev, title, summary, body, author, change, section, created_at)
       SELECT ?, id, ?, title, summary, body, updated_by, 'edited', NULL, updated_at FROM kb_entries WHERE id = ?`,
      ...[newUuid(), rev, id],
    );
  }
  store.run("UPDATE kb_entries SET rev = ? WHERE id = ? AND rev <> ?", rev, id, rev);
}

/**
 * Once every entry and folder is in: what the entries written refer to. One
 * the file does not have, or that is not here, leaves the one here, except the
 * successor of an entry that the file says has none any more.
 */
function nameKnowledge(m: Merge, written: KnowledgeWritten[]): void {
  const { store } = m;
  for (const { x, id } of written) {
    const folderId = folderHere(m, x.context_folder);
    store.run(
      `UPDATE kb_entries SET superseded_by = CASE WHEN ? THEN coalesce(?, superseded_by) END,
         context_branch = CASE WHEN ? IS NOT NULL THEN ? WHEN context_folder_id IS NOT NULL THEN context_branch END,
         context_folder_id = coalesce(?, context_folder_id), created_topic_id = coalesce(?, created_topic_id)
       WHERE id = ?`,
      ...[Number(x.state === "superseded"), findId(store, "kb_entries", x.superseded_by)],
      ...[folderId, x.context_branch, folderId, findId(store, "topics", x.created_topic), id],
    );
  }
}

/**
 * The sources that the entries written, and those of the same version here (a
 * source alone makes no new one), do not name yet. A newer one here may have
 * replaced its own. A file in a folder that is not here is left out.
 */
function mergeLinks(m: Merge, written: KnowledgeWritten[], same: KnowledgeWritten[]): void {
  const { store } = m;
  for (const { x, id: entryId } of [...written, ...same]) {
    for (const l of x.links) {
      const folderId = folderHere(m, l.folder);
      const oneTarget = (l.target_uuid === null) !== (l.target_text === null);
      if (!knownSource(l.kind) || !oneTarget || (l.kind === "file" && folderId === null)) continue;
      const known = store.get<{ id: number }>(
        `SELECT id FROM kb_links
         WHERE entry_id = ? AND kind = ? AND target_uuid IS ? AND target_text IS ? AND folder_id IS ?`,
        ...[entryId, l.kind, l.target_uuid, l.target_text, folderId],
      );
      if (known) {
        // As the entry was last checked, where it is taken from the file.
        if (written.some(({ id }) => id === entryId)) {
          store.run("UPDATE kb_links SET blob = ? WHERE id = ?", l.blob, known.id);
        }
        continue;
      }
      store.run(
        `INSERT INTO kb_links (uuid, entry_id, kind, target_uuid, target_text, folder_id, blob, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (uuid) DO NOTHING`,
        ...[l.uuid, entryId, l.kind, l.target_uuid, l.target_text, folderId, l.blob, l.created_at, l.created_by],
      );
    }
  }
}

/** The later decision about two entries wins. */
function mergePairs({ store, file }: Merge): void {
  for (const p of file.kb_pairs) {
    const x = findId(store, "kb_entries", p.a);
    const y = findId(store, "kb_entries", p.b);
    if (x === null || y === null || x === y) continue;
    store.run(
      `INSERT INTO kb_pairs (a, b, kind, state, score, created_at, created_by, resolved_at, resolved_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (a, b, kind) DO UPDATE SET state = excluded.state, score = excluded.score,
         resolved_at = excluded.resolved_at, resolved_by = excluded.resolved_by
       WHERE coalesce(excluded.resolved_at, excluded.created_at) > coalesce(kb_pairs.resolved_at, kb_pairs.created_at)`,
      ...[Math.min(x, y), Math.max(x, y), p.kind, p.state, p.score],
      ...[p.created_at, p.created_by, p.resolved_at, p.resolved_by],
    );
  }
}

// ---- folders and questions ----

function mergeFolders({ store, file, author, place, report, standIns }: Merge): void {
  const after = place.after("folders", OWN_LEVEL);
  for (const x of file.folders) {
    const action = decide(store, "folders", x);
    const here =
      action.do === "insert" ? null : store.value<string>("SELECT path FROM folders WHERE id = ?", action.id);
    const moves = action.do === "insert" || (action.do === "update" && !isAgent(author) && here !== x.path);
    // Acta checks that every folder exists, and on Windows that alone sends
    // the person's credentials to the computer a path names.
    if (moves && !isProbeSafe(x.path)) {
      if (action.do === "insert") report.foldersRefused++;
      else report.folders.skipped++;
      continue;
    }
    if (action.do === "skip") {
      count(report.folders, action);
      continue;
    }
    const owner = place.owner("folders", action, x);
    // An owner has a path once: another folder of its own there stands for this one.
    const comes = action.do === "insert" ? x.deleted_at : mergedDeleted(action, x).at;
    if (comes === null && (moves || (action.do === "update" && action.deletedAt !== null))) {
      const path = moves ? x.path : (here as string);
      const own = folders(store, ownerOf(owner)).find(
        (f) => same(currentOs, f.path, path) && (action.do === "insert" || f.id !== action.id),
      );
      if (own) {
        standIns.set(x.uuid, own.id);
        report.folders.skipped++;
        continue;
      }
    }
    count(report.folders, action);
    const id = put(store, "folders", action, x, {
      ...ownerColumns(owner),
      position: place.position("folders", action, x.position + (isOwnLevel(owner) ? after : 0)),
      name: x.name,
      icon: (FOLDER_ICONS as readonly string[]).includes(x.icon) ? x.icon : "",
      // They let Claude Code commit and push there, and the file may come from
      // anyone: a folder new here, or at a new path, is Manual.
      ...(moves && { path: x.path, commit_mode: "manual", commit_as_user: null, commit_on_default: 0 }),
    }) as number;
    if (moves) forgetIdentity(store, id);
  }
}

function mergeQuestions({ store, file, place, report }: Merge): void {
  const after = place.after("questions", OWN_LEVEL);
  for (const x of file.questions) {
    const action = decide(store, "questions", x);
    count(report.questions, action);
    if (action.do === "skip") continue;
    const owner = place.owner("questions", action, x);
    const id = put(store, "questions", action, x, {
      ...plain("questions", x),
      ...ownerColumns(owner),
      position: place.position("questions", action, x.position + (isOwnLevel(owner) ? after : 0)),
      ...contactColumn(store, "asked_contact_id", x.asked_to),
      // A file of part of a project may not have it.
      decision_entry_id: findId(store, "entries", x.decision_entry),
    }) as number;
    seenOnImport(store, "question", id, x.updated_at);
  }
}

// ---- files and transcripts ----

/** Stores the contents that are not here yet, each checked against its name. Returns their ids by hash. */
function putContents({ store, file }: Merge): Map<string, number> {
  const ids = new Map<string, number>();
  for (const { hash, size, content } of file.blobs) {
    const known = blobId(store, hash);
    if (known === null && content === null) continue;
    if (known === null && content !== null) {
      if (content.length > MAX_FILE_BYTES || content.length !== size || hashOf(content) !== hash) {
        throw invalid("the content of a file in the backup is damaged");
      }
    }
    ids.set(hash, known ?? putBlob(store, content as Buffer));
  }
  return ids;
}

type Attached = Record<"project_id" | "note_id" | "entry_id" | "topic_id" | "epic_id", number | null>;

/**
 * Through "Into", a file here stays where it is, unless the file has since
 * filed the note it was on; a new one is in the project of its owner.
 */
function attachedInPlace(store: Store, action: Action, filed: Attached, movedFrom: number | null): Attached {
  if (action.do === "update") {
    const here = store.get<Attached>(
      "SELECT project_id, note_id, entry_id, topic_id, epic_id FROM attachments WHERE id = ?",
      action.id,
    );
    if (here && (here.note_id === null || here.note_id !== movedFrom)) return here;
  }
  const projectId = store.value<number>(
    `SELECT project_id FROM notes WHERE id = ? UNION ALL SELECT project_id FROM epics WHERE id = ?
     UNION ALL SELECT project_id FROM topics WHERE id = coalesce(?, (SELECT topic_id FROM entries WHERE id = ?))`,
    ...[filed.note_id, filed.epic_id, filed.topic_id, filed.entry_id],
  );
  return { ...filed, project_id: projectId ?? null };
}

function mergeAttachments({ store, file, place, report }: Merge, contents: Map<string, number>): void {
  for (const x of file.attachments) {
    const name = cleanName(x.name);
    const blob = contents.get(x.blob) ?? blobId(store, x.blob);
    if (blob === null) {
      report.filesMissing.push(name);
      continue;
    }
    const action = decide(store, "attachments", x);
    count(report.attachments, action);
    if (action.do === "skip") continue;
    const owners = {
      note_id: optionalId(store, "notes", x.note),
      entry_id: optionalId(store, "entries", x.entry),
      topic_id: optionalId(store, "topics", x.topic),
      epic_id: optionalId(store, "epics", x.epic),
    };
    if (Object.values(owners).filter((id) => id !== null).length !== 1) {
      throw invalid("an attached file of the backup must have exactly one owner");
    }
    const movedFrom = findId(store, "notes", x.moved_from_note);
    if (action.do === "update") {
      // Edited on the other computer: the content it had here stays as a version.
      store.run(
        `INSERT INTO attachment_versions (attachment_id, blob_id, replaced_at, replaced_by)
         SELECT id, blob_id, ?, ? FROM attachments WHERE id = ? AND blob_id <> ?`,
        ...[Date.now(), x.updated_by, action.id, blob],
      );
    }
    const values: Values = {
      ...(place.inPlace
        ? attachedInPlace(store, action, { project_id: null, ...owners }, movedFrom)
        : { ...owners, project_id: place.project(x.project) }),
      ...{ blob_id: blob, name, moved_from_note_id: movedFrom },
      position: place.position("attachments", action, x.position),
    };
    put(store, "attachments", action, x, values);
  }
}

function mergeTranscripts({ store, file, place, report }: Merge): void {
  for (const x of file.transcripts) {
    const action = decide(store, "transcripts", x);
    count(report.transcripts, action);
    if (action.do === "skip") continue;
    const owner = place.owner("transcripts", action, x);
    const id = put(store, "transcripts", action, x, {
      ...plain("transcripts", x),
      ...ownerColumns(owner),
      lines: x.text.split("\n").length - Number(x.text.endsWith("\n") || x.text === ""),
      chars: [...x.text].length,
      outputs: JSON.stringify(x.outputs),
    }) as number;
    store.run("DELETE FROM transcript_people WHERE transcript_id = ?", id);
    const people = new Set(x.participants.map((uuid) => contactId(store, uuid)).filter((id) => id !== null));
    for (const [position, contact] of [...people].entries()) {
      store.run(
        "INSERT INTO transcript_people (transcript_id, contact_id, position) VALUES (?, ?, ?)",
        ...[id, contact, position],
      );
    }
  }
}
