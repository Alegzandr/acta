/** The sources a knowledge entry names (ADR 0015, 5): records, commits and files. */
import { invalid, notFound } from "../error.ts";
import { type Author, type KbLink, type KbLinkKind, type RecordKind, type RecordRef, shortId } from "../model.ts";
import { length } from "../text.ts";
import { newUuid } from "../time.ts";
import { entry } from "./kb.ts";
import type { Store } from "./store.ts";

/** Longest path a source may name, in characters. */
const PATH_MAX = 300;

export type KbSource =
  | { type: "record"; record: RecordRef }
  /** 7 to 40 hexadecimal digits. */
  | { type: "commit"; commit: string }
  /** A path from the root of the folder's repository, with its git blob id as it is now. */
  | { type: "file"; folderId: number; path: string; blob?: string | null };

/** The records an entry may name, and their tables. */
const TABLES = {
  topic: "topics",
  entry: "entries",
  question: "questions",
  note: "notes",
  kb: "kb_entries",
  transcript: "transcripts",
} as const satisfies Partial<Record<RecordKind, string>>;
type Linkable = keyof typeof TABLES;
const isLinkable = (kind: string): kind is Linkable => Object.hasOwn(TABLES, kind);

export function liveFolder(store: Store, id: number): void {
  if (!store.get("SELECT id FROM folders WHERE id = ? AND deleted_at IS NULL", id))
    throw notFound(shortId("folder", id));
}

interface Target {
  kind: KbLinkKind;
  uuid?: string;
  text?: string;
  folderId?: number;
  blob?: string | null;
}

function targetOf(store: Store, source: KbSource): Target {
  switch (source.type) {
    case "record": {
      const { kind, id } = source.record;
      if (!isLinkable(kind)) {
        const what = shortId(kind, id);
        throw invalid(`${what} cannot be a source (a topic, entry, question, note, transcript or K id can)`);
      }
      const uuid = store.value<string>(`SELECT uuid FROM ${TABLES[kind]} WHERE id = ? AND deleted_at IS NULL`, id);
      if (uuid === undefined) throw notFound(shortId(kind, id));
      return { kind, uuid };
    }
    case "commit": {
      const text = source.commit.trim().toLowerCase();
      if (!/^[0-9a-f]{7,40}$/.test(text)) throw invalid("a commit is 7 to 40 hex digits");
      return { kind: "commit", text };
    }
    case "file": {
      const text = source.path.trim().replaceAll("\\", "/");
      if (!text || length(text) > PATH_MAX) throw invalid(`a file path is 1 to ${PATH_MAX} chars`);
      if (text.startsWith("/") || text.includes(":") || text.split("/").includes("..")) {
        throw invalid("a file path is relative to the repository root");
      }
      liveFolder(store, source.folderId);
      return { kind: "file", text, folderId: source.folderId, blob: source.blob ?? null };
    }
    default:
      throw invalid("unknown source");
  }
}

/** Null when the entry names it already. */
function addTarget(store: Store, id: number, target: Target, author: Author, now: number): number | null {
  const { kind, uuid = null, text = null, folderId = null, blob = null } = target;
  const known = store.get(
    `SELECT id FROM kb_links
     WHERE entry_id = ? AND kind = ? AND target_uuid IS ? AND target_text IS ? AND folder_id IS ?`,
    id,
    kind,
    uuid,
    text,
    folderId,
  );
  if (known) return null;
  return store.run(
    `INSERT INTO kb_links (uuid, entry_id, kind, target_uuid, target_text, folder_id, blob, created_at, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newUuid(now),
    id,
    kind,
    uuid,
    text,
    folderId,
    blob,
    now,
    author,
  ).id;
}

/** Adds sources, except those the entry names already, and returns their ids. */
export function addSources(
  store: Store,
  id: number,
  sources: readonly KbSource[],
  author: Author,
  now = Date.now(),
): number[] {
  if (sources.length === 0) return [];
  return store.write(() => {
    entry(store, id);
    const added = sources
      .map((source) => addTarget(store, id, targetOf(store, source), author, now))
      .filter((link) => link !== null);
    if (added.length > 0) {
      // When all its files are in one folder, that is where the entry is true (ADR 0015, 4).
      store.run(
        `UPDATE kb_entries SET context_folder_id =
           (SELECT min(folder_id) FROM kb_links WHERE entry_id = kb_entries.id AND kind = 'file')
         WHERE id = ? AND context_folder_id IS NULL
           AND (SELECT count(DISTINCT folder_id) FROM kb_links WHERE entry_id = kb_entries.id AND kind = 'file') = 1`,
        id,
      );
    }
    return added;
  });
}

type LinkRow = Omit<KbLink, "record"> & { uuid: string | null };

function rows(store: Store, id: number): LinkRow[] {
  return store.all<LinkRow>(
    `SELECT id, kind, target_uuid AS uuid, target_text AS text, folder_id AS folderId, blob, created_at AS createdAt,
            created_by AS createdBy
     FROM kb_links WHERE entry_id = ? ORDER BY id`,
    id,
  );
}

/** Whether the table takes it: a newer build's kind is refused there. */
export const knownSource = (kind: string) => isLinkable(kind) || kind === "commit" || kind === "file";

/** An entry's sources, oldest first. */
export function links(store: Store, id: number): KbLink[] {
  entry(store, id);
  return rows(store, id).map(({ uuid, ...link }) => {
    const { kind } = link;
    let record: RecordRef | null = null;
    if (uuid !== null && isLinkable(kind)) {
      const found = store.value<number>(`SELECT id FROM ${TABLES[kind]} WHERE uuid = ?`, uuid);
      if (found !== undefined) record = { kind, id: found };
    }
    return { ...link, kind: knownSource(kind) ? kind : "unknown", record };
  });
}

/** Copies the sources of one entry that another does not name. Returns the new ids. */
export function copySources(store: Store, from: number, to: number, author: Author, now: number): number[] {
  return rows(store, from)
    .filter((link) => knownSource(link.kind))
    .map(({ kind, uuid, text, folderId, blob }) =>
      addTarget(
        store,
        to,
        {
          kind,
          blob,
          ...(uuid !== null && { uuid }),
          ...(text !== null && { text }),
          ...(folderId !== null && { folderId }),
        },
        author,
        now,
      ),
    )
    .filter((link) => link !== null);
}
