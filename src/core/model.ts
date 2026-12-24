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
