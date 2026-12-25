/** What the knowledge pages show at once: a list of entries, one entry with what surrounds it. */
import { ActaError } from "../error.ts";
import {
  type Author,
  folderName,
  type KbEntry,
  type KbFlag,
  type KbKindRefusal,
  type KbRevisionSummary,
  type KbSummary,
  type Owner,
  type Page,
  type PageRequest,
  type RecordRef,
  refId,
  shortId,
} from "../model.ts";
import { mergeOver } from "../sections.ts";
import { folder } from "./folders.ts";
import { entry, history, type KbFilter, revision, rollup, rollupCondition, update } from "./kb.ts";
import { links } from "./kb-links.ts";
import { flags, pairsOf } from "./kb-pairs.ts";
import { kindRefusal } from "./kb-states.ts";
import { note } from "./notes.ts";
import { question } from "./questions.ts";
import { topic } from "./records.ts";
import { excerpt, ftsQuery, isLong, SNIPPET_CLOSE, SNIPPET_OPEN } from "./search.ts";
import type { Store } from "./store.ts";
import { entry as timelineEntry } from "./timeline.ts";

const PAGE = 200;
function whole<T>(load: (page: PageRequest) => Page<T>): T[] {
  const items: T[] = [];
  for (;;) {
    const page = load({ offset: items.length, limit: PAGE });
    items.push(...page.items);
    if (page.items.length === 0 || items.length >= page.total) return items;
  }
}

export interface KbRows {
  live: KbSummary[];
  /** Superseded or retired, the last to change first. */
  inactive: KbSummary[];
  /** By id; an entry with none is left out. */
  flags: Record<number, KbFlag[]>;
}

/** Every entry of an owner and of what it holds. */
export const entriesUnder = (store: Store, owner: Owner, states: KbFilter["states"]): KbSummary[] =>
  whole((page) => rollup(store, owner, { states }, page));

export function kbRows(store: Store, owner: Owner): KbRows {
  const live = entriesUnder(store, owner, "live");
  return {
    live,
    inactive: entriesUnder(store, owner, "inactive").sort((a, b) => b.updatedAt - a.updatedAt || b.id - a.id),
    flags: flags(
      store,
      live.map(({ id }) => id),
    ),
  };
}

export interface KbFound {
  id: number;
  /** The words found are between `SNIPPET_OPEN` and `SNIPPET_CLOSE`. */
  snippet: string;
}

/** The live entries under an owner that hold the words typed, best match first. Null when nothing was typed. */
export function findRows(store: Store, { owner, query }: { owner: Owner; query: string }): KbFound[] | null {
  const words = ftsQuery(query);
  if (words === null) return null;
  const { sql, params } = rollupCondition(store, owner);
  const rows = store.all<{ id: number; snippet: string | null; body: string | null }>(
    `SELECT k.id, CASE WHEN NOT ${isLong("k.body")} THEN snippet(kb_fts, -1, ?, ?, '…', 16) END AS snippet,
            CASE WHEN ${isLong("k.body")} THEN k.body END AS body
     FROM kb_fts JOIN kb_entries k ON k.id = kb_fts.rowid
     WHERE kb_fts MATCH ? AND k.deleted_at IS NULL AND k.state = 'live' AND ${sql}
     ORDER BY bm25(kb_fts), k.id`,
    SNIPPET_OPEN,
    SNIPPET_CLOSE,
    words,
    ...params,
  );
  return rows.map(({ id, snippet, body }) => ({ id, snippet: snippet ?? excerpt(body ?? "", words) }));
}

/** A source as its row says it. */
export type KbSourceView =
  | { kind: "record"; ref: string; title: string; record: RecordRef; owner: Owner | null }
  /** An entry of a topic's timeline. */
  | { kind: "entry"; ref: string; topicId: number; topic: string; at: number }
  | { kind: "commit"; sha: string }
  /** `path` is that of its repository; `folder` the name of the folder it is in. */
  | { kind: "file"; path: string; folder: string }
  /** A record this database does not have. */
  | { kind: "missing" };

export interface KbReading {
  entry: KbEntry;
  /** Newest first. */
  history: KbRevisionSummary[];
  flags: KbFlag[];
  sources: KbSourceView[];
  /** The entries its notice names, by id: the one that took its place, those it may repeat or contradict. */
  others: Record<number, { title: string; summary: string }>;
  /** Why it cannot be made a memory, or a document. Null when it can, and when it is no longer live. */
  kindRefusal: KbKindRefusal | null;
  /** What is above its topic. */
  above: Owner | null;
  /** The folder a branch memory is true in, by name. */
  branchFolder: string | null;
}

/** Null for what is not there, or no longer. */
function ifThere<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (error instanceof ActaError && error.code === "not_found") return null;
    throw error;
  }
}

function sourceView(store: Store, record: RecordRef): KbSourceView {
  const row = (title: string, owner: Owner | null = null): KbSourceView => ({
    ...{ kind: "record", ref: refId(record), title, record, owner },
  });
  const { kind, id } = record;
  switch (kind) {
    case "topic":
      return row(topic(store, id).title);
    case "kb":
      return row(entry(store, id).title);
    case "question": {
      const { text, owner } = question(store, id);
      return row(text, owner);
    }
    case "note": {
      const { text, projectId } = note(store, id);
      return row(text.split("\n", 1)[0] ?? "", { level: "project", id: projectId });
    }
    case "transcript": {
      const found = store.get<{ title: string }>(
        "SELECT title FROM transcripts WHERE id = ? AND deleted_at IS NULL",
        id,
      );
      return found ? row(found.title) : { kind: "missing" };
    }
    case "entry": {
      const { topicId, seq, createdAt } = timelineEntry(store, id);
      const ref = shortId("topic", topicId);
      const { title } = topic(store, topicId);
      return { kind: "entry", ref: seq === null ? ref : `${ref}#${seq}`, topicId, topic: title, at: createdAt };
    }
    default:
      return { kind: "missing" };
  }
}

/** All that an entry's page says that needs neither git nor the sessions. */
export function reading(store: Store, id: number): KbReading {
  const found = entry(store, id);
  const { owner, supersededBy, contextBranch, contextFolderId, projectId } = found;
  const nameOf = (folderId: number | null) =>
    (folderId !== null && ifThere(() => folderName(folder(store, folderId)))) || "";
  const sources = links(store, id).map(({ kind, record, text, folderId }): KbSourceView => {
    if (record) return ifThere(() => sourceView(store, record)) ?? { kind: "missing" };
    if (text === null) return { kind: "missing" };
    return kind === "commit" ? { kind, sha: text } : { kind: "file", path: text, folder: nameOf(folderId) };
  });
  const named = pairsOf(store, id).map(({ a, b }) => (a === id ? b : a));
  if (supersededBy !== null) named.push(supersededBy);
  const others: KbReading["others"] = {};
  for (const other of named) {
    const there = ifThere(() => entry(store, other));
    if (there) others[other] = { title: there.title, summary: there.summary };
  }
  let above: Owner | null = null;
  if (owner.level === "topic") {
    const { epicId } = topic(store, owner.id);
    above = epicId === null ? { level: "project", id: projectId } : { level: "epic", id: epicId };
  }
  return {
    entry: found,
    history: whole((page) => history(store, id, page)),
    flags: flags(store, [id])[id] ?? [],
    sources,
    others,
    kindRefusal: found.state === "live" ? kindRefusal(store, found) : null,
    above,
    branchFolder: contextBranch === null ? null : nameOf(contextFolderId),
  };
}

/** Whether an entry says now what it said at a revision: what an undo of a save expects. */
export function saysAsAt(store: Store, { id, rev }: { id: number; rev: number }): boolean {
  const [now, then] = [entry(store, id), revision(store, id, rev)];
  return now.title === then.title && now.summary === then.summary && now.body === then.body;
}

export interface KbText {
  title: string;
  summary: string;
  body: string;
}

/**
 * Saves what was typed over the revision `base`. A newer one, by Claude Code,
 * is kept too when it changed other sections, or not the text; otherwise the
 * save is refused as stale, and nothing is written.
 */
export function saveText(
  store: Store,
  { id, base, title, summary, body }: KbText & { id: number; base: number },
  author: Author,
): { rev: number; before: number; merged: boolean } {
  return store.write(() => {
    const theirs = entry(store, id);
    const save = (text: string) =>
      update(store, id, { expectedRev: theirs.rev, title, summary, edit: { type: "body", text } }, author);
    // Verified, moved or retired and live again since: the text is the one that was edited.
    if (theirs.rev === base || ifThere(() => saysAsAt(store, { id, rev: base }))) {
      return { rev: save(body), before: theirs.rev, merged: false };
    }
    const old = ifThere(() => revision(store, id, base));
    const both = old && mergeOver(old, { title, summary, body }, theirs);
    if (both == null) {
      const { rev } = theirs;
      throw new ActaError("stale_revision", `stale revision: the current revision is ${rev}`, { current: rev });
    }
    return { rev: save(both), before: theirs.rev, merged: true };
  });
}
