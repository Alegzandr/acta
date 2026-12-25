/**
 * What a backup is written from (ADR 0006): every record of the database, or
 * of one project, the trash included. The contents of files are not in it:
 * `backup.ts` reads each one when it writes it, so that none waits in memory.
 */
import type { ProjectLink } from "../../shared/project-links.ts";
import { isProvider } from "../../shared/providers.ts";
import { ActaError, notFound } from "../error.ts";
import { shortId } from "../model.ts";
import { profile } from "../store/people.ts";
import type { SqlValue, Store } from "../store/store.ts";
import { exportVault } from "../store/vault-exchange.ts";
import {
  CLAUDE_ONLY_VERSION,
  type ExportFile,
  FORMAT_NAME,
  FORMAT_VERSION,
  LINK_SHAPE,
  MAX_DOCUMENT_BYTES,
  NO_PROJECT_TRANSCRIPT_VERSION,
  RECORDS,
  REVISION_SHAPE,
  type Shape,
  TABLE,
  type X,
  type XBlob,
  XKINDS,
  type XKind,
  type XLink,
  type XPair,
  type XRevision,
} from "./format.ts";
import { namesIn } from "./named.ts";

/** Fields that are read apart from their record's row. */
const APART: ReadonlySet<string> = new Set(["revisions", "links", "participants", "outputs", "blob", "size"]);

const columns = (shape: Shape) =>
  Object.entries(shape)
    .filter(([name]) => !APART.has(name) || shape === LINK_SHAPE)
    .map(([name, { column, ref }]) =>
      ref
        ? `(SELECT uuid FROM ${ref} WHERE id = x.${column ?? `${name}_id`}) AS "${name}"`
        : `x.${column ?? name} AS "${name}"`,
    );

/** Rows of `x` as the shape writes them: SQLite has no booleans. */
function read<T>(store: Store, shape: Shape, extra: string[], from: string, ...params: SqlValue[]): T[] {
  const rows = store.all<Record<string, unknown>>(
    `SELECT ${[...columns(shape), ...extra].join(", ")} FROM ${from}`,
    ...params,
  );
  const booleans = Object.keys(shape).filter((name) => shape[name]?.bool);
  for (const row of rows) for (const name of booleans) row[name] = row[name] === null ? null : Boolean(row[name]);
  return rows as T[];
}

/** SQL: the rows of a kind that go with project `?`. A contact of every project goes when the project names it. */
const IN_PROJECT: Partial<Record<XKind, string>> = {
  projects: "x.id = ?",
  entries: "x.topic_id IN (SELECT id FROM topics WHERE project_id = ?)",
  contacts: `x.id IN (WITH p AS (SELECT ? AS id)
    SELECT c.id FROM contacts c, p WHERE c.project_id = p.id
    UNION SELECT c.id FROM contacts c WHERE c.project_id IS NULL AND c.id IN (
      SELECT asked_contact_id FROM questions, p WHERE project_id = p.id
      UNION SELECT report_contact_id FROM topics, p WHERE project_id = p.id
      UNION SELECT report_contact_id FROM epics, p WHERE project_id = p.id
      UNION SELECT report_contact_id FROM notes, p WHERE project_id = p.id
      UNION SELECT contact_id FROM transcript_people JOIN transcripts t ON t.id = transcript_id, p
            WHERE t.project_id = p.id))`,
};

/** What a kind reads beside its own columns, and from where. */
const EXTRA: Partial<Record<XKind, { columns: string[]; join?: string }>> = {
  knowledge: { columns: ["x.id AS id"] },
  attachments: {
    columns: ["b.hash AS blob", "b.size AS size"],
    join: "JOIN attachment_blobs b ON b.id = x.blob_id AND b.complete = 1",
  },
  transcripts: {
    columns: [
      "x.outputs AS outputs",
      `(SELECT json_group_array(uuid) FROM (SELECT c.uuid FROM transcript_people p JOIN contacts c ON c.id = p.contact_id
        WHERE p.transcript_id = x.id ORDER BY p.position, c.id)) AS participants`,
    ],
  },
};

function records<K extends XKind>(store: Store, kind: K, projectId: number | null): X<K>[] {
  const extra = EXTRA[kind];
  const only = projectId === null ? "" : `WHERE ${IN_PROJECT[kind] ?? "x.project_id = ?"}`;
  const from = `${TABLE[kind]} x ${extra?.join ?? ""} ${only} ORDER BY x.uuid`;
  return read(store, RECORDS[kind], extra?.columns ?? [], from, ...(projectId === null ? [] : [projectId]));
}

function knowledge(store: Store, projectId: number | null): X<"knowledge">[] {
  type Row = X<"knowledge"> & { id: number };
  return (records(store, "knowledge", projectId) as Row[]).map(({ id, ...row }) => ({
    ...row,
    verified_at: row.verified_at ?? row.updated_at,
    verified_by: row.verified_by ?? row.updated_by,
    revisions: read<XRevision>(store, REVISION_SHAPE, [], "kb_revisions x WHERE x.entry_id = ? ORDER BY rev, uuid", id),
    links: read<XLink>(store, LINK_SHAPE, [], "kb_links x WHERE x.entry_id = ? ORDER BY uuid", id),
  }));
}

function parsed<T>(text: unknown): T[] {
  try {
    const list = JSON.parse(String(text));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

const projects = (store: Store, projectId: number | null) =>
  records(store, "projects", projectId).map((row) => ({ ...row, web_links: parsed<ProjectLink>(row.web_links) }));

const transcripts = (store: Store, projectId: number | null) =>
  records(store, "transcripts", projectId).map((row) => ({
    ...row,
    participants: parsed<string>(row.participants),
    outputs: parsed<{ kind: string; uuid: string }>(row.outputs),
  }));

const pairs = (store: Store, projectId: number | null) =>
  store.all<XPair>(
    `SELECT a.uuid AS a, b.uuid AS b, x.kind, x.state, x.score, x.created_at, x.created_by, x.resolved_at, x.resolved_by
     FROM kb_pairs x JOIN kb_entries a ON a.id = x.a JOIN kb_entries b ON b.id = x.b
     WHERE ? IS NULL OR (a.project_id = ? AND b.project_id = ?) ORDER BY a.uuid, b.uuid, x.kind`,
    ...[projectId, projectId, projectId],
  );

/** Each content once, without its bytes. */
const blobs = (store: Store, projectId: number | null): XBlob[] =>
  store
    .all<Omit<XBlob, "content">>(
      `SELECT hash, size, media_type FROM attachment_blobs WHERE complete = 1 AND id IN (
         SELECT blob_id FROM attachments WHERE ? IS NULL OR project_id = ?) ORDER BY hash`,
      ...[projectId, projectId],
    )
    .map((blob) => ({ ...blob, content: null }));

/** Whether an agent other than Claude wrote any of it. The names of the fields that say who. */
function namesOthers(value: unknown): boolean {
  if (typeof value !== "object" || value === null || value instanceof Uint8Array) return false;
  return Object.entries(value).some(([name, one]) =>
    typeof one === "string"
      ? /(?:^author|^actor|_by)$/.test(name) && one !== "claude" && isProvider(one)
      : namesOthers(one),
  );
}

/** The earliest version that says all of it. */
export function versionOf(file: ExportFile): number {
  if (file.transcripts.some(({ epic, topic }) => epic === null && topic === null)) return FORMAT_VERSION;
  return namesOthers(file) ? NO_PROJECT_TRANSCRIPT_VERSION : CLAUDE_ONLY_VERSION;
}

/** Everything, or one project. */
export function exportFile(store: Store, projectId: number | null): ExportFile {
  return store.read(() => {
    const uuid = projectId === null ? null : store.value<string>("SELECT uuid FROM projects WHERE id = ?", projectId);
    if (projectId !== null && uuid === undefined) throw notFound(shortId("project", projectId));
    const lists = Object.fromEntries(XKINDS.map((kind) => [kind, [] as unknown[]]));
    for (const kind of XKINDS) lists[kind] = kind === "knowledge" ? [] : records(store, kind, projectId);
    const own = projectId === null ? profile(store) : null;
    const file: ExportFile = {
      ...(lists as { [K in XKind]: X<K>[] }),
      projects: projects(store, projectId),
      knowledge: knowledge(store, projectId),
      transcripts: transcripts(store, projectId),
      format: FORMAT_NAME,
      version: FORMAT_VERSION,
      exported_at: Date.now(),
      project: uuid ?? null,
      // It is the person's own: it does not go with a project.
      profile: own && (own.name || own.jobTitle) ? { name: own.name, job_title: own.jobTitle } : null,
      blobs: blobs(store, projectId),
      kb_pairs: pairs(store, projectId),
      names: [],
      vault: exportVault(store, projectId),
    };
    return { ...file, names: namesIn(store, file), version: versionOf(file) };
  });
}

/**
 * Refuses a backup whose files would make it larger than an import reads.
 * Base64 takes 4 characters for 3 bytes; the records get a 64th of the limit.
 */
export function checkFilesFit(file: ExportFile, limit = MAX_DOCUMENT_BYTES): void {
  const bytes = file.blobs.reduce((sum, { size }) => sum + size, 0);
  const size = Math.ceil(bytes / 3) * 4;
  if (size + limit / 64 > limit) {
    throw new ActaError("too_large", "the files are too large for one backup; make it without them", { size, limit });
  }
}
