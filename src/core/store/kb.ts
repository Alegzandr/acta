/**
 * Knowledge entries (ADR 0007): documents and memories on a project, an epic
 * or a topic, with every revision, the scope an agent looks up from and the
 * roll-up a person looks down on.
 */
import { ActaError, invalid, notFound } from "../error.ts";
import {
  type Author,
  clampPage,
  type KbChange,
  type KbEntry,
  type KbKind,
  type KbRevision,
  type KbRevisionSummary,
  type KbState,
  type KbSummary,
  type Level,
  type Owner,
  type Page,
  type PageRequest,
  shortId,
} from "../model.ts";
import { appendSection, replaceSection } from "../sections.ts";
import { newUuid } from "../time.ts";
import { addSources, type KbSource, liveFolder } from "./kb-links.ts";
import { type OwnerRow, ownerIds, ownerOf, sameOwner } from "./owners.ts";
import { epic, project, topic } from "./records.ts";
import { STAMP_COLS } from "./rows.ts";
import { ftsQuery, SNIPPET_CLOSE, SNIPPET_OPEN } from "./search.ts";
import { required, type SqlValue, type Store } from "./store.ts";

const CHANGES: ReadonlySet<string> = new Set([
  "created",
  "created_from_file",
  "edited",
  "replaced_section",
  "appended_section",
  "moved",
  "restored",
  "verified",
  "superseded",
  "retired",
  "made_live",
  "merged",
  "to_memory",
  "to_document",
  "import",
  "checked",
  "unchecked",
] satisfies KbChange[]);

/** What a write says about where it comes from (ADR 0015, 5): nothing for the human's. */
export interface KbProvenance {
  /** The Claude Code session. Local: never exported. */
  session?: string | null;
  branch?: string | null;
}

export interface KbContext extends KbProvenance {
  /** Creation only: the topic the session works on. */
  topicId?: number | null;
  /** Creation only: true only in this folder, and with a branch, only on it. */
  contextFolderId?: number | null;
  contextBranch?: string | null;
  sources?: readonly KbSource[];
  /** An edit: `sources` take the place of those the entry has. */
  replaceSources?: boolean;
}

// ---- one entry ----

type EntryRow = Omit<KbEntry, "owner"> & OwnerRow;

export function entry(store: Store, id: number): KbEntry {
  const found = entryAny(store, id);
  if (found.deletedAt !== null) throw notFound(shortId("kb", id));
  return found;
}

/** The same, in the trash too. */
export function entryAny(store: Store, id: number): KbEntry {
  const row = store.get<EntryRow>(
    `SELECT id, kind, project_id AS projectId, epic_id AS epicId, topic_id AS topicId, title, summary, body, rev,
            created_by AS createdBy, ${STAMP_COLS}, coalesce(verified_at, updated_at) AS verifiedAt,
            coalesce(verified_by, updated_by) AS verifiedBy, state, superseded_by AS supersededBy,
            context_branch AS contextBranch, context_folder_id AS contextFolderId,
            created_session AS createdSession, created_topic_id AS createdTopicId
     FROM kb_entries WHERE id = ?`,
    id,
  );
  if (!row) throw notFound(shortId("kb", id));
  const { epicId, topicId, ...rest } = row;
  return { ...rest, owner: ownerOf({ projectId: row.projectId, epicId, topicId }) };
}

/** The entry, unless it moved on from the revision the writer read. */
export function entryAt(store: Store, id: number, expectedRev?: number | null): KbEntry {
  const current = entry(store, id);
  if (expectedRev != null && expectedRev !== current.rev) {
    throw new ActaError("stale_revision", `stale revision: the current revision is ${current.rev}`, {
      current: current.rev,
    });
  }
  return current;
}

export interface NewKb {
  owner: Owner;
  kind: KbKind;
  title: string;
  /** One line, required: an agent decides on it what to open. */
  summary: string;
  body: string;
  /** Read from a `.md` or `.txt` file: the history says so. */
  fromFile?: boolean;
}

export function create(store: Store, input: NewKb, author: Author, context: KbContext = {}): number {
  const title = required("title", input.title);
  const summary = required("summary", input.summary);
  const { contextFolderId = null, contextBranch = null, topicId: focus = null } = context;
  if (input.kind !== "document" && input.kind !== "memory") throw invalid("an entry is a document or a memory");
  checkText(input.body);
  if (contextBranch !== null && contextFolderId === null) throw invalid("a branch context needs its folder");
  return store.write(() => {
    const { projectId, epicId, topicId } = ownerIds(store, input.owner);
    if (contextFolderId !== null) liveFolder(store, contextFolderId);
    if (focus !== null) topic(store, focus);
    const now = Date.now();
    const { id } = store.run(
      `INSERT INTO kb_entries (uuid, project_id, epic_id, topic_id, kind, title, summary, body, rev, created_by,
                               created_at, updated_at, updated_by, verified_at, verified_by, context_branch,
                               context_folder_id, created_session, created_topic_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newUuid(now),
      projectId,
      epicId,
      topicId,
      input.kind,
      title,
      summary,
      input.body,
      author,
      now,
      now,
      author,
      now,
      author,
      contextBranch,
      contextFolderId,
      context.session ?? null,
      focus,
    );
    const change = input.fromFile ? "created_from_file" : "created";
    addRevision(store, id, 1, { title, summary, body: input.body }, { change, author, now, from: context });
    addSources(store, id, context.sources ?? [], author, now);
    return id;
  });
}

/** How a save changes the body. */
export type KbEdit =
  | { type: "body"; text: string }
  /** One section by its outline number, renamed with `heading`. */
  | { type: "replace_section"; section: string; heading?: string; text: string }
  | { type: "append_section"; heading: string; text: string }
  /** The body with one task ticked or cleared; `item`: what it says. */
  | { type: "task"; text: string; item: string; checked: boolean };

export interface KbPatch {
  /** The revision the writer read: any other current one refuses the save. */
  expectedRev?: number | null;
  title?: string;
  summary?: string;
  edit?: KbEdit;
}

function checkText(text: string): void {
  if (typeof text !== "string") throw invalid("the text is missing");
}

function applyEdit(current: KbEntry, edit?: KbEdit): { body: string; change: KbChange; section?: string } {
  if (edit) checkText(edit.text);
  switch (edit?.type) {
    case undefined:
      return { body: current.body, change: "edited" };
    case "body":
      return { body: edit.text, change: "edited" };
    case "replace_section": {
      const done = replaceSection(current.body, edit.section, edit.text, edit.heading);
      if (!done) throw notFound(`section ${edit.section} of ${shortId("kb", current.id)}`);
      return { body: done.body, change: "replaced_section", section: done.title };
    }
    case "append_section": {
      const heading = required("heading", edit.heading);
      return { body: appendSection(current.body, heading, edit.text), change: "appended_section", section: heading };
    }
    case "task":
      return { body: edit.text, change: edit.checked ? "checked" : "unchecked", section: edit.item };
    default:
      throw invalid("unknown edit");
  }
}

/**
 * Saves a new revision and returns its number, or the current one when nothing
 * changed. Only a new body asserts that the text is true (ADR 0015, 1).
 */
export function update(store: Store, id: number, patch: KbPatch, author: Author, context: KbContext = {}): number {
  return store.write(() => {
    const current = entryAt(store, id, patch.expectedRev);
    const title = patch.title === undefined ? current.title : required("title", patch.title);
    const summary = patch.summary === undefined ? current.summary : required("summary", patch.summary);
    const { body, change, section } = applyEdit(current, patch.edit);
    const now = Date.now();
    const named = sourcesOf(store, id);
    if (context.replaceSources) store.run("DELETE FROM kb_links WHERE entry_id = ?", id);
    addSources(store, id, context.sources ?? [], author, now);
    const newBody = body !== current.body;
    if (!newBody && title === current.title && summary === current.summary) {
      // No revision, but stamped: an export carries the sources to another machine.
      if (sourcesOf(store, id) !== named) {
        store.run("UPDATE kb_entries SET updated_at = ?, updated_by = ? WHERE id = ?", now, author, id);
      }
      return current.rev;
    }
    return revise(store, id, { title, summary, body }, { change, note: section, author, now, from: context }, newBody);
  });
}

/** What an entry names as its sources, to tell whether they changed. */
const sourcesOf = (store: Store, id: number) =>
  JSON.stringify(
    store.all(
      `SELECT kind, target_uuid, target_text, folder_id, blob FROM kb_links WHERE entry_id = ?
       ORDER BY kind, target_uuid, target_text, folder_id`,
      id,
    ),
  );

/** Files an entry at another level. */
export function move(store: Store, id: number, owner: Owner, author: Author): number {
  return store.write(() => {
    const ids = ownerIds(store, owner);
    const current = entry(store, id);
    if (sameOwner(current.owner, owner)) return current.rev;
    setOwner(store, id, ids);
    return revise(store, id, current, { change: "moved", author });
  });
}

export function setOwner(store: Store, id: number, { projectId, epicId, topicId }: OwnerRow): void {
  store.run(
    "UPDATE kb_entries SET project_id = ?, epic_id = ?, topic_id = ? WHERE id = ?",
    projectId,
    epicId,
    topicId,
    id,
  );
}

// ---- revisions ----

type Text = Pick<KbEntry, "title" | "summary" | "body">;

interface Revision {
  change: KbChange;
  /** What the history shows beside the change: a section, an id, a reason. */
  note?: string | null | undefined;
  author: Author;
  now?: number;
  from?: KbProvenance;
}

function addRevision(store: Store, id: number, rev: number, text: Text, r: Revision & { now: number }): void {
  store.run(
    `INSERT INTO kb_revisions (uuid, entry_id, rev, title, summary, body, author, change, section, created_at,
                               session, branch)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newUuid(r.now),
    id,
    rev,
    text.title,
    text.summary,
    text.body,
    r.author,
    r.change,
    r.note ?? null,
    r.now,
    r.from?.session ?? null,
    r.from?.branch ?? null,
  );
}

/**
 * Makes `text` the entry's next revision and returns its number; `verified`
 * when that asserts it is true. Only inside a `write`.
 */
export function revise(store: Store, id: number, text: Text, revision: Revision, verified = false): number {
  const { author, now = Date.now() } = revision;
  // Above every revision kept: an import may have brought higher numbers.
  const last = store.value<number>("SELECT max(rev) FROM kb_revisions WHERE entry_id = ?", id) ?? 0;
  const rev = last + 1;
  store.run(
    "UPDATE kb_entries SET title = ?, summary = ?, body = ?, rev = ?, updated_at = ?, updated_by = ? WHERE id = ?",
    text.title,
    text.summary,
    text.body,
    rev,
    now,
    author,
    id,
  );
  if (verified) setVerified(store, id, now, author);
  addRevision(store, id, rev, text, { ...revision, now });
  return rev;
}

export function setVerified(store: Store, id: number, at: number, by: Author): void {
  store.run("UPDATE kb_entries SET verified_at = ?, verified_by = ? WHERE id = ?", at, by, id);
}

const changeOf = (change: string): KbChange => (CHANGES.has(change) ? (change as KbChange) : "unknown");

/** A page of an entry's revisions, newest first, without their text. */
export function history(store: Store, id: number, page?: PageRequest): Page<KbRevisionSummary> {
  entry(store, id);
  const { offset, limit } = clampPage(page);
  const rows = store.all<KbRevisionSummary>(
    `SELECT rev, author, change, section, length(CAST(body AS BLOB)) AS size, created_at AS createdAt, session, branch
     FROM kb_revisions WHERE entry_id = ? ORDER BY rev DESC LIMIT ? OFFSET ?`,
    id,
    limit,
    offset,
  );
  return {
    items: rows.map((r) => ({ ...r, change: changeOf(r.change) })),
    total: store.value<number>("SELECT count(*) FROM kb_revisions WHERE entry_id = ?", id) ?? 0,
    offset,
  };
}

export function revision(store: Store, id: number, rev: number): KbRevision {
  const row = store.get<KbRevision>(
    `SELECT uuid, rev, title, summary, body, author, change, section, created_at AS createdAt, session, branch
     FROM kb_revisions WHERE entry_id = ? AND rev = ?`,
    id,
    rev,
  );
  if (!row) throw notFound(`${shortId("kb", id)} rev ${rev}`);
  return { ...row, change: changeOf(row.change) };
}

/** Makes an old text current again, which asserts that it is true. */
export function restoreRevision(store: Store, id: number, rev: number, author: Author): number {
  return store.write(() => {
    entry(store, id);
    return revise(store, id, revision(store, id, rev), { change: "restored", note: `rev ${rev}`, author }, true);
  });
}

// ---- lists ----

/** Where an agent works: its attached folder and the branch checked out there. */
export interface KbPlace {
  folderId: number | null;
  branch: string | null;
}

export interface KbFilter {
  kind?: KbKind | undefined;
  createdBy?: Author | undefined;
  level?: Level | undefined;
  /** Live entries unless said otherwise; "inactive" is superseded or retired. */
  states?: "live" | "inactive" | "all" | undefined;
  /** Within a level, as a person's page lists them. */
  documentsFirst?: boolean | undefined;
  /**
   * An agent's place (ADR 0015, 4): the memories of other branches are left
   * out, and the rest ranks by branch, folder, level and verified date.
   */
  place?: KbPlace | undefined;
}

/** A piece of SQL on `kb_entries k` and what it binds. */
export interface Condition {
  sql: string;
  params: SqlValue[];
}

/** What an agent at `owner` sees, looking up: its own, its epic's, its project's. */
export function scopeCondition(store: Store, owner: Owner): Condition {
  // An id that does not apply is null, which equals nothing.
  const { projectId, topicId } = ownerIds(store, owner);
  const epicId = topicId === null ? (owner.level === "epic" ? owner.id : null) : topic(store, topicId).epicId;
  return {
    sql: "(k.topic_id = ? OR k.epic_id = ? OR (k.project_id = ? AND k.epic_id IS NULL AND k.topic_id IS NULL))",
    params: [topicId, epicId, projectId],
  };
}

/** What a person at `owner` sees, looking down: its own and those of all it holds. */
export function rollupCondition(store: Store, { level, id }: Owner): Condition {
  switch (level) {
    case "project":
      return { sql: "k.project_id = ?", params: [project(store, id).id] };
    case "epic":
      return {
        sql: `(k.epic_id = ? OR ${IN_EPIC})`,
        params: [epic(store, id).id, id],
      };
    case "topic":
      return { sql: "k.topic_id = ?", params: [topic(store, id).id] };
    default:
      throw invalid("an owner is a project, an epic or a topic");
  }
}

/** Filed on a live topic of an epic. */
export const IN_EPIC = "k.topic_id IN (SELECT id FROM topics WHERE epic_id = ? AND deleted_at IS NULL)";

/** Not a memory of another branch than `place`'s. Never null, so it can be negated. */
const visibleFrom = ({ folderId, branch }: KbPlace): Condition => ({
  sql: "coalesce(k.context_branch IS NULL OR (k.context_folder_id = ? AND k.context_branch = ?), 0)",
  params: [folderId, branch],
});

const STATES = new Map(Object.entries({ live: "k.state = 'live'", inactive: "k.state <> 'live'", all: "TRUE" }));
const LEVELS = {
  topic: "k.topic_id IS NOT NULL",
  epic: "k.epic_id IS NOT NULL",
  project: "k.epic_id IS NULL AND k.topic_id IS NULL",
};
const LEVEL_RANK = `CASE WHEN ${LEVELS.topic} THEN 0 WHEN ${LEVELS.epic} THEN 1 ELSE 2 END`;

type SummaryRow = Omit<KbSummary, "owner"> & OwnerRow;

function list(store: Store, within: Condition, filter: KbFilter, page?: PageRequest): Page<KbSummary> {
  const { offset, limit } = clampPage(page);
  const { kind, createdBy, level, states = "live", place, documentsFirst } = filter;
  const conditions: Condition[] = [
    { sql: "k.deleted_at IS NULL", params: [] },
    within,
    { sql: STATES.get(states) ?? "FALSE", params: [] },
  ];
  if (kind) conditions.push({ sql: "k.kind = ?", params: [kind] });
  if (createdBy) conditions.push({ sql: "k.created_by = ?", params: [createdBy] });
  if (level) conditions.push({ sql: Object.hasOwn(LEVELS, level) ? LEVELS[level] : "FALSE", params: [] });
  if (place) conditions.push(visibleFrom(place));
  const from = `FROM kb_entries k WHERE ${conditions.map((c) => c.sql).join(" AND ")}`;
  const params = conditions.flatMap((c) => c.params);
  const order: Condition = place
    ? {
        sql: `CASE WHEN k.context_branch IS NOT NULL THEN 0 WHEN k.context_folder_id = ? THEN 1 ELSE 2 END,
              ${LEVEL_RANK}, coalesce(k.verified_at, k.updated_at) DESC, k.id DESC`,
        params: [place.folderId],
      }
    : { sql: `${LEVEL_RANK}, ${documentsFirst ? "k.kind = 'memory', " : ""}k.updated_at DESC, k.id DESC`, params: [] };
  const rows = store.all<SummaryRow>(
    `SELECT k.id, k.kind, k.project_id AS projectId, k.epic_id AS epicId, k.topic_id AS topicId, k.title, k.summary,
            k.rev, length(CAST(k.body AS BLOB)) AS size, k.created_by AS createdBy, k.updated_at AS updatedAt,
            k.updated_by AS updatedBy, coalesce(k.verified_at, k.updated_at) AS verifiedAt, k.state
     ${from} ORDER BY ${order.sql} LIMIT ? OFFSET ?`,
    ...params,
    ...order.params,
    limit,
    offset,
  );
  return {
    items: rows.map(({ projectId, epicId, topicId, ...rest }) => ({
      ...rest,
      owner: ownerOf({ projectId, epicId, topicId }),
    })),
    total: store.value<number>(`SELECT count(*) ${from}`, ...params) ?? 0,
    offset,
  };
}

/** Topic first, then epic, then project; the latest first within a level. */
export const scope = (store: Store, owner: Owner, filter: KbFilter = {}, page?: PageRequest) =>
  list(store, scopeCondition(store, owner), filter, page);

export const rollup = (store: Store, owner: Owner, filter: KbFilter = {}, page?: PageRequest) =>
  list(store, rollupCondition(store, owner), filter, page);

export interface KbCounts {
  /** Live entries, by kind. */
  documents: number;
  memories: number;
  superseded: number;
  retired: number;
}

/** What an agent's scope holds. */
export function counts(store: Store, owner: Owner): KbCounts {
  const { sql, params } = scopeCondition(store, owner);
  const found: KbCounts = { documents: 0, memories: 0, superseded: 0, retired: 0 };
  for (const { state, kind, n } of store.all<{ state: KbState; kind: KbKind; n: number }>(
    `SELECT k.state, k.kind, count(*) AS n FROM kb_entries k WHERE k.deleted_at IS NULL AND ${sql}
     GROUP BY k.state, k.kind`,
    ...params,
  )) {
    if (state !== "live") found[state] += n;
    else found[kind === "document" ? "documents" : "memories"] += n;
  }
  return found;
}

/** Live memories of an agent's scope that `place` does not see: those of other branches. */
export function otherBranches(store: Store, owner: Owner, place: KbPlace): number {
  const within = scopeCondition(store, owner);
  const visible = visibleFrom(place);
  return (
    store.value<number>(
      `SELECT count(*) FROM kb_entries k
       WHERE k.deleted_at IS NULL AND k.state = 'live' AND ${within.sql} AND NOT ${visible.sql}`,
      ...within.params,
      ...visible.params,
    ) ?? 0
  );
}

// ---- search ----

export interface KbHit {
  id: number;
  owner: Owner;
  title: string;
  /** About sixteen words around the match, the words found between `SNIPPET_OPEN` and `SNIPPET_CLOSE`. */
  snippet: string;
}

/** Full-text search over what an agent at `owner` sees, best match first. */
export function search(
  store: Store,
  owner: Owner,
  text: string,
  filter: { kind?: KbKind | undefined } = {},
  page?: PageRequest,
): Page<KbHit> {
  const { offset, limit } = clampPage(page);
  const within = scopeCondition(store, owner);
  const words = ftsQuery(text);
  if (words === null) return { items: [], total: 0, offset };
  const from = `FROM kb_fts JOIN kb_entries k ON k.id = kb_fts.rowid
    WHERE kb_fts MATCH ? AND k.deleted_at IS NULL AND k.state = 'live' AND ${within.sql}
      AND k.kind = coalesce(?, k.kind)`;
  const params = [words, ...within.params, filter.kind ?? null];
  const rows = store.all<Omit<KbHit, "owner"> & OwnerRow>(
    `SELECT k.id, k.project_id AS projectId, k.epic_id AS epicId, k.topic_id AS topicId, k.title,
            snippet(kb_fts, -1, ?, ?, '…', 16) AS snippet
     ${from} ORDER BY bm25(kb_fts), k.id LIMIT ? OFFSET ?`,
    SNIPPET_OPEN,
    SNIPPET_CLOSE,
    ...params,
    limit,
    offset,
  );
  return {
    items: rows.map(({ id, title, snippet, ...ids }) => ({ id, owner: ownerOf(ids), title, snippet })),
    total: store.value<number>(`SELECT count(*) ${from}`, ...params) ?? 0,
    offset,
  };
}
