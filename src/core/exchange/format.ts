/**
 * What a backup holds (ADR 0006): one JSON document with every record of the
 * database, or of one project, the trash included. Records name each other by
 * UUID, local ids never leave. The Rust app wrote the same document, so names
 * and meanings here do not change without a new `FORMAT_VERSION`.
 *
 * Each kind of record is described once, below: how a field is read from a
 * file (which may come from anyone), and the column it is kept in. Export
 * (`export.ts`) and import (`import.ts`) both follow it.
 */
import { isEmail } from "../../shared/message.ts";
import { cleanLinks, type ProjectLink } from "../../shared/project-links.ts";
import { type IsoDate, parseIsoDate } from "../date.ts";
import { ActaError, invalid } from "../error.ts";
import { AUTHORS, type Author, COMMIT_MODES, PRIORITIES, type Priority, type RecordKind, STATUSES } from "../model.ts";

export const FORMAT_NAME = "acta";
/** What this build writes, and the newest it reads. */
export const FORMAT_VERSION = 10;
/** Version 10 puts transcripts on projects. A backup without one says an earlier version, for an older Acta to read. */
export const NO_PROJECT_TRANSCRIPT_VERSION = 9;
/** Version 9 adds the authors `codex` and `gemini`: without them either, it says this. */
export const CLAUDE_ONLY_VERSION = 8;
/** The first one a backup held. */
export const OLDEST_FORMAT_VERSION = 5;
/** The largest document an import reads: 512 MiB. */
export const MAX_DOCUMENT_BYTES = 512 * 1024 * 1024;

export interface Field<T> {
  /** Throws `invalid` for a value that is not one. `at` names the field, never its content. */
  read(value: unknown, at: string): T;
  /** The column, when it is not the field's name. */
  column?: string;
  /** The field is the UUID of a row of this table; the column holds its id. */
  ref?: string;
  /** Left out of the document when null. */
  omit?: boolean;
  bool?: boolean;
}

export type Shape = Record<string, Field<unknown>>;
export type Row<S extends Shape> = { [K in keyof S]: S[K] extends Field<infer T> ? T : never };

const wrong = (at: string) => invalid(`the backup has an unexpected value in ${at}`);

function field<T>(accepts: (value: unknown) => boolean): Field<T> {
  return {
    read(value, at) {
      if (!accepts(value)) throw wrong(at);
      return value as T;
    },
  };
}

/** Null too, or absent. */
const maybe = <T>(of: Field<T>): Field<T | null> => ({ ...of, read: (v, at) => (v == null ? null : of.read(v, at)) });
/** The same, and left out of the document when null. */
const optional = <T>(of: Field<T>): Field<T | null> => ({ ...maybe(of), omit: true });
const orElse = <T>(of: Field<T>, absent: T): Field<T> => ({
  ...of,
  read: (v, at) => (v === undefined ? absent : of.read(v, at)),
});
const named = <T>(column: string, of: Field<T>): Field<T> => ({ ...of, column });

const text = field<string>((v) => typeof v === "string");
const int = field<number>(Number.isSafeInteger);
const real = field<number>(Number.isFinite);
const bool: Field<boolean> = { ...field((v) => typeof v === "boolean"), bool: true };
const day = field<IsoDate>((v) => typeof v === "string" && parseIsoDate(v) !== null);
const oneOf = <const T extends string>(...allowed: readonly T[]) =>
  field<T>((v) => (allowed as readonly unknown[]).includes(v));
const author = oneOf<Author>(...AUTHORS);
/** Of a project. One that Acta would not open does not come in: a file may come from anyone. */
const webLinks: Field<ProjectLink[]> = {
  read(value, at) {
    const links = cleanLinks(value);
    if (links === null) throw wrong(at);
    return links;
  },
};
/** None is null. Undefined in the backups of an Acta that had none: the one here then stays. */
const priority: Field<Priority | null | undefined> = {
  read: (v, at) => (v === undefined ? undefined : maybe(oneOf(...PRIORITIES)).read(v, at)),
};
const email = field<string>((v) => typeof v === "string" && isEmail(v));
/** What a field refers to; its column is `<name>_id` unless named. */
const ref = (table: string): Field<string> => ({ ...text, ref: table });

function listOf<T>(of: Field<T>): Field<T[]> {
  return {
    read(value, at) {
      if (value === undefined) return [];
      if (!Array.isArray(value)) throw wrong(at);
      return value.map((item) => of.read(item, at));
    },
  };
}

export function readShape<S extends Shape>(shape: S, value: unknown, at: string): Row<S> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw wrong(at);
  const from = value as Record<string, unknown>;
  const row: Record<string, unknown> = {};
  for (const [name, of] of Object.entries(shape)) row[name] = of.read(from[name], `${at}.${name}`);
  return row as Row<S>;
}

const shaped = <S extends Shape>(shape: S): Field<Row<S>> => ({
  read: (value, at) => readShape(shape, value, at),
});

const STAMP = {
  uuid: text,
  created_at: int,
  updated_at: int,
  updated_by: author,
  deleted_at: maybe(int),
  deleted_by: maybe(author),
};
export type XStamp = Row<typeof STAMP>;

const REPORT = {
  report_to: named("report_contact_id", optional(ref("contacts"))),
  reported_at: optional(int),
  reported_by: optional(author),
};
export type XReport = Row<typeof REPORT>;

/** The owner of a question, an entry, a folder or a transcript: the topic, else the epic, else the project. */
const OWNER = { project: ref("projects"), epic: maybe(ref("epics")), topic: maybe(ref("topics")) };

const REVISION = {
  ...{ uuid: text, rev: int, title: text, summary: text, body: text, author, change: text },
  ...{ section: maybe(text), created_at: int, branch: optional(text) },
};
export type XRevision = Row<typeof REVISION>;

const LINK = {
  ...{ uuid: text, kind: text, target_uuid: optional(text), target_text: optional(text) },
  ...{ folder: optional(ref("folders")), blob: optional(text), created_at: int, created_by: author },
};
export type XLink = Row<typeof LINK>;

export const REVISION_SHAPE = REVISION;
export const LINK_SHAPE = LINK;

export const RECORDS = {
  projects: {
    ...STAMP,
    ...{ title: text, description: text, position: int },
    ...{ active_folder: optional(ref("folders")), due_on: optional(day) },
    /** Absent from the backups of an Acta that had none: those here then stay. */
    web_links: named("links", maybe(webLinks)),
  },
  epics: {
    ...STAMP,
    ...{ project: ref("projects"), title: text, description: text, state: text, position: int },
    ...{ active_folder: optional(ref("folders")), due_on: optional(day) },
    ...REPORT,
  },
  topics: {
    ...STAMP,
    ...{ project: ref("projects"), epic: maybe(ref("epics")), title: text, description: text },
    ...{
      status: oneOf(...STATUSES),
      priority,
      state: text,
      state_updated_at: maybe(int),
      state_updated_by: maybe(author),
    },
    ...{ position: int, active_folder: optional(ref("folders")), due_on: optional(day) },
    ...REPORT,
  },
  entries: {
    ...STAMP,
    ...{ topic: ref("topics"), seq: maybe(int), kind: oneOf("progress", "decision", "discussion", "system") },
    ...{ author, text, event: maybe(text), old_value: maybe(text), new_value: maybe(text) },
  },
  notes: {
    ...STAMP,
    ...{ project: ref("projects"), text, author, filed_topic: maybe(ref("topics")), filed_at: maybe(int) },
    ...{ filed_epic: optional(ref("epics")), filed_by: optional(author) },
    ...{ report_to: REPORT.report_to, filed_entry: optional(ref("entries")) },
    ...{ answers: named("answers", optional(ref("questions"))), filed_question: optional(ref("questions")) },
  },
  knowledge: {
    ...STAMP,
    ...OWNER,
    ...{ kind: oneOf("document", "memory"), title: text, summary: text, body: text, rev: int, created_by: author },
    ...{ verified_at: optional(int), verified_by: optional(author) },
    state: orElse(oneOf("live", "superseded", "retired"), "live"),
    superseded_by: named("superseded_by", optional(ref("kb_entries"))),
    ...{ context_branch: optional(text), context_folder: optional(ref("folders")) },
    ...{ created_topic: optional(ref("topics")), revisions: listOf(shaped(REVISION)), links: listOf(shaped(LINK)) },
  },
  /** A path only means something on the machine it came from. */
  folders: {
    ...STAMP,
    ...OWNER,
    ...{ path: text, position: int, name: orElse(text, ""), icon: orElse(text, "") },
    commit_mode: orElse(oneOf(...COMMIT_MODES), "manual"),
    ...{ commit_as_user: optional(bool), commit_on_default: orElse(bool, false) },
  },
  questions: {
    ...STAMP,
    ...OWNER,
    ...{ text, asked_to: named("asked_contact_id", maybe(ref("contacts"))), expected_on: maybe(day) },
    ...{ status: oneOf("open", "answered", "dropped"), answer: maybe(text), resolved_at: maybe(int) },
    ...{ resolved_by: maybe(author), decision_entry: maybe(ref("entries")), position: int, created_by: author },
  },
  /** Its level is the epic, else the project, else all projects. */
  contacts: {
    ...STAMP,
    ...{ project: maybe(ref("projects")), epic: maybe(ref("epics")), name: text, job_title: maybe(text) },
    ...{ company: maybe(text), email: optional(email), address_note: maybe(text), created_by: author },
    merged_into: named("merged_into", optional(ref("contacts"))),
  },
  /** Exactly one of `note`, `entry`, `topic` and `epic` (their descriptions) owns it. */
  attachments: {
    ...STAMP,
    ...{ project: ref("projects"), note: optional(ref("notes")), entry: optional(ref("entries")) },
    ...{ topic: optional(ref("topics")), epic: optional(ref("epics")), name: text, position: int },
    ...{ moved_from_note: optional(ref("notes")), created_by: author },
    /** The hash of its content, and its size: columns of the content, not of the row. */
    ...{ blob: text, size: int },
  },
  transcripts: {
    ...STAMP,
    ...OWNER,
    ...{ title: text, met_on: maybe(day), source: text, text, participants: listOf(text) },
    ...{ processed_at: optional(int), processed_by: optional(author) },
    ...{ outputs: listOf(shaped({ kind: text, uuid: text })), created_by: author },
  },
};

export type XKind = keyof typeof RECORDS;
export type X<K extends XKind> = Row<(typeof RECORDS)[K]>;

export const TABLE = {
  ...{ projects: "projects", epics: "epics", topics: "topics", entries: "entries", notes: "notes" },
  ...{ knowledge: "kb_entries", folders: "folders", questions: "questions", contacts: "contacts" },
  ...{ attachments: "attachments", transcripts: "transcripts" },
} as const satisfies Record<XKind, string>;

const PAIR = {
  ...{ a: text, b: text, kind: oneOf("duplicate", "conflict"), state: oneOf("open", "distinct", "resolved") },
  ...{ score: real, created_at: int, created_by: author, resolved_at: optional(int), resolved_by: optional(author) },
};
export type XPair = Row<typeof PAIR>;

/** One distinct content. In memory it is bytes, or null when the export left files out. */
export interface XBlob {
  /** SHA-256, lowercase hex. */
  hash: string;
  size: number;
  media_type: string;
  content: Buffer | null;
}
const BLOB = { hash: text, size: int, media_type: text, content: optional(field<Buffer>(Buffer.isBuffer)) };

// ---- the vault (ADR 0018, 9): sealed values stay sealed, `store/vault-exchange.ts` writes and merges them ----

const VAULT_KEY = {
  ...{ uuid: text, key_id: text, kind: text, wrap: text, created_at: int, imported_at: optional(int) },
};
export type XVaultKey = Row<typeof VAULT_KEY>;

const VAULT_ENTRY = {
  ...STAMP,
  ...{ project: maybe(ref("projects")), epic: maybe(ref("epics")), title: text, kind: text },
  ...{ username: optional(text), sites: listOf(text) },
  access: shaped({
    ...{ on: orElse(bool, false), sign_in: orElse(bool, false), http: orElse(bool, false), run: orElse(bool, false) },
    ...{ http_hosts: maybe(listOf(text)), ask: orElse(text, "session") },
  }),
  ...{ last_used_at: optional(int), last_used_by: optional(author), created_by: author },
  fields: listOf(shaped({ uuid: text, name: text, secret: bool, value: optional(text), position: int })),
  secrets: listOf(shaped({ field: text, key_id: text, sealed: text })),
  activity: listOf(
    shaped({
      ...{ uuid: text, at: int, actor: text, action: text, outcome: maybe(text), session: maybe(text) },
      ...{ page: maybe(text), instance: maybe(int), target: maybe(text) },
    }),
  ),
};
export type XVaultEntry = Row<typeof VAULT_ENTRY>;

const VAULT = { uuid: text, created_at: int, keys: listOf(shaped(VAULT_KEY)), entries: listOf(shaped(VAULT_ENTRY)) };
export type XVault = Row<typeof VAULT>;

// ---- the document ----

/** The record that a number written in the texts names, on the installation that made the file. */
const NAME = { name: text, uuid: text };
export type XName = Row<typeof NAME>;

const PROFILE = { name: maybe(text), job_title: maybe(text) };

export type ExportFile = { [K in XKind]: X<K>[] } & {
  format: string;
  version: number;
  exported_at: number;
  /** The exported project, or null for everything. */
  project: string | null;
  profile: Row<typeof PROFILE> | null;
  blobs: XBlob[];
  kb_pairs: XPair[];
  /** Empty in the backups of an Acta that did not say it: their texts then stay as they are. */
  names: XName[];
  vault: XVault | null;
};

export const XKINDS = Object.keys(RECORDS) as XKind[];
/** Version 5 has the kinds of the first backups; what came later may be absent. */
const REQUIRED: ReadonlySet<XKind> = new Set([
  ...(["projects", "epics", "topics", "entries", "notes", "knowledge", "folders"] as const),
]);

/** Refuses a document that is not Acta's, or of a version this build does not read. */
export function checkHeader(format: unknown, version: unknown): void {
  if (format !== FORMAT_NAME || !Number.isSafeInteger(version)) throw invalid("this is not an Acta backup");
  const found = version as number;
  if (found > FORMAT_VERSION) {
    throw new ActaError("format_too_new", `this backup was made by a newer Acta (format ${found}); update Acta`, {
      ...{ found, supported: FORMAT_VERSION },
    });
  }
  if (found < OLDEST_FORMAT_VERSION) {
    throw new ActaError("format_too_old", `this backup has format ${found}, which Acta no longer reads`, {
      ...{ found, oldest: OLDEST_FORMAT_VERSION },
    });
  }
}

/** Checks a parsed document field by field: whatever is wrong is refused before anything is written. */
export function readDocument(value: unknown): ExportFile {
  if (typeof value !== "object" || value === null) throw invalid("this is not an Acta backup");
  const from = value as Record<string, unknown>;
  checkHeader(from.format, from.version);
  const lists: Record<string, unknown> = {};
  for (const kind of XKINDS) {
    if (REQUIRED.has(kind) && from[kind] === undefined) throw wrong(kind);
    lists[kind] = listOf(shaped(RECORDS[kind] as Shape)).read(from[kind], kind);
  }
  return {
    ...(lists as { [K in XKind]: X<K>[] }),
    format: FORMAT_NAME,
    version: from.version as number,
    exported_at: int.read(from.exported_at, "exported_at"),
    project: maybe(text).read(from.project, "project"),
    profile: maybe(shaped(PROFILE)).read(from.profile, "profile"),
    blobs: listOf(shaped(BLOB)).read(from.blobs, "blobs"),
    kb_pairs: listOf(shaped(PAIR)).read(from.kb_pairs, "kb_pairs"),
    names: listOf(shaped(NAME)).read(from.names, "names"),
    vault: maybe(shaped(VAULT)).read(from.vault, "vault"),
  };
}

const omitted = (shape: Shape) =>
  Object.entries(shape)
    .filter(([, of]) => of.omit)
    .map(([name]) => name);
/** Every name that is left out when null, wherever it appears with that rule. */
const OMIT = new Map<string, ReadonlySet<string>>(
  Object.entries({ ...RECORDS, kb_pairs: PAIR, revisions: REVISION, links: LINK, blobs: BLOB }).map(
    ([list, shape]) => [list, new Set(omitted(shape as Shape))] as const,
  ),
);

/** A record as it is written in the list called `list`. */
export function documentRow(list: string, row: object): Record<string, unknown> {
  const omit = OMIT.get(list);
  // The Rust app reads no folder without it.
  const out: Record<string, unknown> = list === "folders" ? { local: true } : {};
  for (const [name, value] of Object.entries(row)) {
    if (value === null && omit?.has(name)) continue;
    const nested = Array.isArray(value) && OMIT.has(name) ? value.map((item) => documentRow(name, item)) : value;
    out[name] = nested;
  }
  return out;
}

/** The kind of record an exported kind is. */
export const RECORD_KIND = {
  ...{ projects: "project", epics: "epic", topics: "topic", entries: "entry", notes: "note", knowledge: "kb" },
  ...{ folders: "folder", questions: "question", contacts: "contact", attachments: "attachment" },
  transcripts: "transcript",
} as const satisfies Record<XKind, RecordKind>;
