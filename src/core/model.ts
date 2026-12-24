/**
 * Domain types: plain data that crosses to the renderer as it is. Ids are the
 * integer keys of the database; people and agents see them with a prefix
 * (`T-42`, `shortId`). The identity that survives export is the UUID.
 */
import type { IsoDate } from "./date.ts";

export type Author = "human" | "claude";

export const STATUSES = ["draft", "planned", "active", "blocked", "done", "dropped"] as const;
export type Status = (typeof STATUSES)[number];
export const isOpen = (status: Status) => status !== "done" && status !== "dropped";

export type EntryKind = "progress" | "decision" | "discussion" | "system";

/** What a system entry records; a newer build's event reads as "unknown". */
export type EventKind =
  "created" | "status" | "moved" | "state" | "restored" | "edited" | "due" | "report" | "reported" | "unknown";

export const ID_PREFIX = {
  project: "P",
  epic: "E",
  topic: "T",
  entry: "TE",
  note: "N",
  kb: "K",
  folder: "F",
  question: "Q",
  contact: "C",
  attachment: "A",
  transcript: "R",
  vaultEntry: "V",
} as const;
export type RecordKind = keyof typeof ID_PREFIX;

export const shortId = (kind: RecordKind, id: number) => `${ID_PREFIX[kind]}-${id}`;

/** Reads `T-42` (any case) or a bare `42`. */
export function parseShortId(kind: RecordKind, text: string): number | null {
  const m = /^(?:([a-z]+)-)?([1-9]\d{0,14})$/i.exec(text.trim());
  if (!m || (m[1] && m[1].toUpperCase() !== ID_PREFIX[kind])) return null;
  return Number(m[2]);
}

/** The level a knowledge entry or a folder is attached to. */
export type Level = "project" | "epic" | "topic";

/** A project, an epic or a topic: what owns knowledge and folders. */
export interface Owner {
  level: Level;
  id: number;
}

export interface RecordRef {
  kind: RecordKind;
  id: number;
}

export interface Stamp {
  uuid: string;
  createdAt: number;
  updatedAt: number;
  updatedBy: Author;
  deletedAt: number | null;
  deletedBy: Author | null;
}

/** A contact as a record shows it: the name drawn now. */
export interface ContactRef {
  id: number;
  name: string;
  inTrash: boolean;
}

export interface Report {
  to: ContactRef | null;
  at: number | null;
  by: Author | null;
}

export interface Project extends Stamp {
  id: number;
  title: string;
  description: string;
  position: number;
  activeFolderId: number | null;
  dueOn: IsoDate | null;
}

export interface Epic extends Project {
  projectId: number;
  state: string;
  report: Report;
}

export interface Topic extends Epic {
  epicId: number | null;
  status: Status;
  stateUpdatedAt: number | null;
  stateUpdatedBy: Author | null;
}

/** Topics done out of topics not dropped. */
export interface Progress {
  done: number;
  total: number;
}

export interface TopicSummary {
  id: number;
  epicId: number | null;
  title: string;
  status: Status;
  position: number;
  /** Timeline entries, system events excluded. */
  entries: number;
  dueOn: IsoDate | null;
  updatedAt: number;
  updatedBy: Author;
  reportTo: ContactRef | null;
  reported: boolean;
}

export interface EpicSummary {
  id: number;
  title: string;
  position: number;
  progress: Progress;
  dueOn: IsoDate | null;
  updatedAt: number;
  reportTo: ContactRef | null;
  reported: boolean;
}

export interface ProjectSummary {
  id: number;
  title: string;
  position: number;
  progress: Progress;
  /** Notes not yet filed. */
  inbox: number;
  /** Live knowledge entries at every level of the project. */
  knowledge: number;
  dueOn: IsoDate | null;
  updatedAt: number;
}

export interface ProjectTree {
  project: ProjectSummary;
  looseTopics: TopicSummary[];
  epics: { epic: EpicSummary; topics: TopicSummary[] }[];
}

export interface Entry extends Stamp {
  id: number;
  topicId: number;
  /** Its number in the topic (`T-42#14`); system events have none. */
  seq: number | null;
  kind: EntryKind;
  author: Author;
  text: string;
  event: { kind: EventKind; old: string | null; new: string | null } | null;
}

export interface Note extends Stamp {
  id: number;
  projectId: number;
  text: string;
  author: Author;
  filedTopicId: number | null;
  filedEpicId: number | null;
  filedAt: number | null;
  filedBy: Author | null;
  reportTo: ContactRef | null;
  answersId: number | null;
  filedQuestionId: number | null;
}

// ---- knowledge (ADR 0007, 0015) ----

export type KbKind = "document" | "memory";

/** Only live entries are listed and searched; the others are read by id. */
export type KbState = "live" | "superseded" | "retired";

/** What a revision did; a newer build's change reads as "unknown". */
export type KbChange =
  | "created"
  | "created_from_file"
  | "edited"
  | "replaced_section"
  | "appended_section"
  | "moved"
  | "restored"
  | "verified"
  | "superseded"
  | "retired"
  | "made_live"
  | "merged"
  | "unknown";

/** An entry without its body: what lists show. */
export interface KbSummary {
  id: number;
  kind: KbKind;
  owner: Owner;
  title: string;
  summary: string;
  rev: number;
  /** Bytes of the body; about four make a token. */
  size: number;
  createdBy: Author;
  updatedAt: number;
  updatedBy: Author;
  /** When someone last asserted that the text is true. */
  verifiedAt: number;
  state: KbState;
}

export interface KbEntry extends Stamp, Omit<KbSummary, "size"> {
  projectId: number;
  body: string;
  verifiedBy: Author;
  supersededBy: number | null;
  /** A branch memory is true only on this branch of its folder. */
  contextBranch: string | null;
  contextFolderId: number | null;
  /** The Claude Code session that created it, and the topic it worked on. */
  createdSession: string | null;
  createdTopicId: number | null;
}

/** One line of the history. */
export interface KbRevisionSummary {
  rev: number;
  author: Author;
  change: KbChange;
  /** The section edited, the other entry of a merge or a supersede, or the reason of a retire. */
  section: string | null;
  size: number;
  createdAt: number;
  /** The Claude Code session that wrote it, and its branch. Never exported. */
  session: string | null;
  branch: string | null;
}

export interface KbRevision extends Omit<KbRevisionSummary, "size"> {
  uuid: string;
  title: string;
  summary: string;
  body: string;
}

/** What an entry may name as its source. */
export type KbLinkKind = "topic" | "entry" | "question" | "note" | "kb" | "transcript" | "commit" | "file" | "unknown";

export interface KbLink {
  id: number;
  kind: KbLinkKind;
  /** The record named; null with no `text` either when this database does not have it. */
  record: RecordRef | null;
  /** A commit id, or a path relative to the root of the folder's repository. */
  text: string | null;
  folderId: number | null;
  /** The file's git blob id when it was recorded. */
  blob: string | null;
  createdAt: number;
  createdBy: Author;
}

export type KbPairKind = "duplicate" | "conflict";
/** Still to look at, kept apart on purpose, or settled. */
export type KbPairState = "open" | "distinct" | "resolved";

/** Two entries the checker found alike or contradictory; `a` is the lower id. */
export interface KbPair {
  a: number;
  b: number;
  kind: KbPairKind;
  state: KbPairState;
  score: number;
  createdAt: number;
  createdBy: Author;
  resolvedAt: number | null;
  resolvedBy: Author | null;
}

/** A reason to look at an entry again: computed when read, never stored. */
export type KbFlag =
  | { kind: "old"; days: number }
  | { kind: "topic_closed"; status: Status }
  | { kind: "conflict" | "duplicate"; id: number }
  | { kind: "folder_removed" };

export interface PageRequest {
  offset?: number;
  limit?: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  offset: number;
}

/** Lists are paged: at most 200 rows a call, 50 unless asked. */
export function clampPage(page: PageRequest = {}): { offset: number; limit: number } {
  return {
    offset: Math.max(0, Math.trunc(page.offset ?? 0)),
    limit: Math.min(200, Math.max(1, Math.trunc(page.limit ?? 50))),
  };
}
