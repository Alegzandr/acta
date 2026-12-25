/**
 * Full-text search (ADR 0003) over titles and content, in FTS5 tables joined
 * to the records to leave out the trash. A word is matched as typed and, from
 * four letters, by its stem, so that "fichiers" finds "fichier". A match in
 * the title ranks first, then the best match, then the newest.
 */
import { invalid } from "../error.ts";
import { clampPage, type Page, type PageRequest, type RecordKind, type RecordRef, type Status } from "../model.ts";
import { fold, length, stem } from "../text.ts";
import type { SqlValue, Store } from "./store.ts";

/** Around each matched word of a snippet. */
export const SNIPPET_OPEN = "\u0002";
export const SNIPPET_CLOSE = "\u0003";
/** Matches ranked per kind, the newest: ranking every match of a common word takes too long. */
const PER_KIND = 200;
const MAX_HITS = 500;
const MAX_WORDS = 16;

export type SearchKind = Exclude<RecordKind, "folder" | "vaultEntry">;

interface Source {
  fts: string;
  table: string;
  /** What the title column of the index is called; null when the record has none. */
  title: { fts: string; col: string } | null;
  projectId?: string;
  topicId: string;
  /** Kept when a search is limited to a project; `project_id` is it, or this. */
  inProject?: string;
  live?: string;
  join?: string;
  /** The column that can hold a long document. */
  long?: string;
  /** Has a topic whose status and epic can be filtered: `t`. */
  topical?: boolean;
}

const TITLE = { fts: "title", col: "x.title" };

const SOURCES: Record<SearchKind, Source> = {
  project: { fts: "projects_fts", table: "projects", title: TITLE, topicId: "NULL", projectId: "x.id" },
  epic: { fts: "epics_fts", table: "epics", title: TITLE, topicId: "NULL" },
  topic: {
    fts: "topics_fts",
    table: "topics",
    title: TITLE,
    topicId: "x.id",
    join: "JOIN topics t ON t.id = x.id",
    topical: true,
  },
  entry: {
    fts: "entries_fts",
    table: "entries",
    title: null,
    topicId: "x.topic_id",
    projectId: "t.project_id",
    join: "JOIN topics t ON t.id = x.topic_id",
    live: "AND t.deleted_at IS NULL",
    topical: true,
  },
  note: { fts: "notes_fts", table: "notes", title: null, topicId: "x.filed_topic_id" },
  kb: {
    fts: "kb_fts",
    table: "kb_entries",
    title: TITLE,
    topicId: "x.topic_id",
    live: "AND x.state = 'live'",
    long: "body",
  },
  question: { fts: "questions_fts", table: "questions", title: { fts: "text", col: "x.text" }, topicId: "x.topic_id" },
  contact: {
    fts: "contacts_fts",
    table: "contacts",
    title: { fts: "name", col: "x.name" },
    topicId: "NULL",
    // One of all projects is seen from each of them.
    inProject: "(x.project_id IS NULL OR x.project_id = ?)",
  },
  attachment: {
    fts: "attachments_fts",
    table: "attachments",
    title: { fts: "name", col: "x.name" },
    topicId: "coalesce(x.topic_id, (SELECT e.topic_id FROM entries e WHERE e.id = x.entry_id))",
    long: "body",
  },
  transcript: { fts: "transcripts_fts", table: "transcripts", title: TITLE, topicId: "x.topic_id", long: "text" },
};
const KINDS = Object.keys(SOURCES) as SearchKind[];

/**
 * Typed text as an FTS5 query, in which nothing typed is syntax: every word
 * quoted, the last one as a prefix, and a longer one also by its stem. Null
 * when there is nothing to look for.
 */
export function ftsQuery(text: string): string | null {
  const words = text
    .replaceAll("\0", " ")
    .split(/\s+/)
    .map((word) => word.replaceAll('"', ""))
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, MAX_WORDS);
  const terms = words.map((word, i) => {
    const typed = `"${word}"${i === words.length - 1 ? "*" : ""}`;
    const folded = fold(word);
    const root = stem(folded);
    const useful = root !== folded && length(root) >= 4 && /^[\p{L}\p{N}]+$/u.test(root);
    return useful ? `(${typed} OR "${root}"*)` : typed;
  });
  return terms.join(" AND ") || null;
}

export interface SearchQuery {
  text: string;
  projectId?: number;
  /** None: every kind. */
  kinds?: SearchKind[];
  /** Topics with one of these statuses, and their entries. Other kinds are not filtered by it. */
  statuses?: Status[];
  /** Only the topics of this epic and their entries. */
  epicId?: number;
}

export interface SearchHit {
  record: RecordRef & { kind: SearchKind };
  /** Null: a contact of all projects. */
  projectId: number | null;
  topicId: number | null;
  /** Empty for entries and notes. */
  title: string;
  inTitle: boolean;
  /** About a dozen words around the match. */
  snippet: string;
}

export interface SearchPage extends Page<SearchHit> {
  /** There may be more matches than `total` says. */
  capped: boolean;
}

interface HitRow {
  kind: SearchKind;
  id: number;
  projectId: number | null;
  topicId: number | null;
  title: string;
  inTitle: number;
}

/** The matches of one kind, with its parameters. */
function matches(kind: SearchKind, fts: string, query: SearchQuery): { sql: string; params: SqlValue[] } {
  const {
    fts: index,
    table,
    title,
    topicId,
    projectId = "x.project_id",
    join = "",
    live = "",
    ...source
  } = SOURCES[kind];
  const params: SqlValue[] = [];
  let inTitle = "0";
  if (title) {
    inTitle = `x.id IN (SELECT rowid FROM ${index} WHERE ${index} MATCH ?)`;
    params.push(`${title.fts} : (${fts})`);
  }
  params.push(fts);
  const conditions = [`${index} MATCH ?`, `x.deleted_at IS NULL ${live}`];
  if (query.projectId !== undefined) {
    conditions.push(source.inProject ?? `${projectId} = ?`);
    params.push(query.projectId);
  }
  const { statuses = [] } = query;
  if (source.topical && statuses.length > 0) {
    conditions.push(`t.status IN (${statuses.map(() => "?").join(", ")})`);
    params.push(...statuses);
  }
  if (query.epicId !== undefined) {
    conditions.push("t.epic_id = ?");
    params.push(query.epicId);
  }
  const sql = `SELECT * FROM (
    SELECT '${kind}' AS kind, x.id, ${projectId} AS projectId, ${topicId} AS topicId,
           ${title?.col ?? "''"} AS title, ${inTitle} AS inTitle, bm25(${index}) AS rank
    FROM ${index} JOIN ${table} x ON x.id = ${index}.rowid ${join}
    WHERE ${conditions.join(" AND ")} ORDER BY ${index}.rowid DESC LIMIT ${PER_KIND})`;
  return { sql, params };
}

export function search(store: Store, query: SearchQuery, page?: PageRequest): SearchPage {
  const { offset, limit } = clampPage(page);
  const fts = ftsQuery(query.text);
  const asked = query.kinds?.length ? KINDS.filter((kind) => query.kinds?.includes(kind)) : KINDS;
  if (query.kinds?.some((kind) => !KINDS.includes(kind))) throw invalid(`kinds are ${KINDS.join(", ")}`);
  const kinds = query.epicId === undefined ? asked : asked.filter((kind) => SOURCES[kind].topical);
  if (fts === null || kinds.length === 0) return { items: [], total: 0, offset, capped: false };

  const parts = kinds.map((kind) => matches(kind, fts, query));
  const rows = store.all<HitRow>(
    `SELECT * FROM (${parts.map((part) => part.sql).join(" UNION ALL ")})
     ORDER BY inTitle DESC, rank, id DESC, kind LIMIT ${MAX_HITS + 1}`,
    ...parts.flatMap((part) => part.params),
  );
  const more = (kind: SearchKind) => {
    const { fts: index } = SOURCES[kind];
    const n = store.value<number>(
      `SELECT count(*) FROM (SELECT rowid FROM ${index} WHERE ${index} MATCH ? LIMIT ${PER_KIND + 1})`,
      fts,
    );
    return (n ?? 0) > PER_KIND;
  };
  const shown = rows.slice(0, MAX_HITS).slice(offset, offset + limit);
  const quotes = snippets(store, shown, fts);
  return {
    items: shown.map(({ kind, id, projectId, topicId, title, inTitle }) => ({
      record: { kind, id },
      projectId,
      topicId,
      title,
      inTitle: inTitle === 1,
      snippet: quotes.get(`${kind}-${id}`) ?? "",
    })),
    total: Math.min(rows.length, MAX_HITS),
    offset,
    capped: rows.length > MAX_HITS || kinds.some(more),
  };
}

/** Made for the page only: one for every match costs far more than the search. By kind and id. */
function snippets(store: Store, rows: HitRow[], fts: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const kind of new Set(rows.map((row) => row.kind))) {
    const { fts: index, long } = SOURCES[kind];
    const short: number[] = [];
    for (const { id } of rows.filter((row) => row.kind === kind)) {
      const text = long
        ? store.value<string>(`SELECT ${long} FROM ${index} WHERE rowid = ? AND ${isLong(long)}`, id)
        : undefined;
      if (text) found.set(`${kind}-${id}`, excerpt(text, fts));
      else short.push(id);
    }
    if (short.length === 0) continue;
    // `+`: looked up by its rowid, SQLite 3.53 quotes the row it read before instead of this one.
    const quoted = store.all<{ id: number; snippet: string }>(
      `SELECT rowid AS id, snippet(${index}, -1, ?, ?, '…', 12) AS snippet
       FROM ${index} WHERE ${index} MATCH ? AND +rowid IN (SELECT value FROM json_each(?))`,
      ...[SNIPPET_OPEN, SNIPPET_CLOSE, fts, JSON.stringify(short)],
    );
    for (const { id, snippet } of quoted) found.set(`${kind}-${id}`, snippet);
  }
  return found;
}

/** FTS5 scores every place of a text for its snippet: a tenth of a second for a long document. */
export const isLong = (column: string) => `length(${column}) > 50000`;

/** What is before and after the first match of an excerpt, in characters. */
const BEFORE = 50;
const AFTER = 90;

/** What `snippet` of FTS5 gives, around the first match and not the best one: for a long text. */
export function excerpt(body: string, fts: string): string {
  // Accents apart from their letters, which the index does not tell apart either.
  const text = body.normalize("NFD");
  const words = [...fts.matchAll(/"([^"]+)"(\*?)/g)].map(([, word = "", prefix]) => {
    const parts =
      word
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .match(/[\p{L}\p{N}]+/gu) ?? [];
    const said = parts.map((part) => [...part].map((char) => `${char}\\p{M}*`).join(""));
    return (
      said.join("[^\\p{L}\\p{N}\\p{M}][^\\p{L}\\p{N}]*") +
      (prefix ? "[\\p{L}\\p{N}\\p{M}]*" : "(?![\\p{L}\\p{N}\\p{M}])")
    );
  });
  const word = new RegExp(`(?<![\\p{L}\\p{N}]\\p{M}*)(?:${words.join("|")})`, "giu");
  const at = Math.max(0, text.search(word));
  const space = text.lastIndexOf(" ", at - BEFORE);
  const from = at <= BEFORE ? 0 : space > at - 2 * BEFORE ? space + 1 : at;
  const cut = text.indexOf(" ", at + AFTER);
  const to = cut < 0 || cut > at + 2 * AFTER ? Math.min(text.length, at + AFTER) : cut;
  const marked = text.slice(from, to).replace(word, (found) => SNIPPET_OPEN + found + SNIPPET_CLOSE);
  return `${from > 0 ? "…" : ""}${marked}${to < text.length ? "…" : ""}`.normalize("NFC");
}
