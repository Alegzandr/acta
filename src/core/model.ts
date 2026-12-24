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

/** The level a knowledge entry, a folder or a question is attached to. */
export type Level = "project" | "epic" | "topic";

/** A project, an epic or a topic: what owns knowledge, folders and questions. */
export interface Owner {
  level: Level;
  id: number;
}

export interface RecordRef {
  kind: RecordKind;
  id: number;
}

export const refId = (ref: RecordRef) => shortId(ref.kind, ref.id);
export const ownerId = (owner: Owner) => shortId(owner.level, owner.id);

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
  projectId: number;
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

/** Where a note went when it left the inbox. */
export type NoteFate =
  | { kind: "open" | "dismissed" }
  | { kind: "topic" | "epic"; id: number }
  /** A project's question the note answered, or became: it has no topic or epic to point to. */
  | { kind: "answered" | "asked"; id: number };

export function noteFate(note: Note): NoteFate {
  // `filedAt` decides: a target without it (an old import) is open.
  if (note.filedAt === null) return { kind: "open" };
  if (note.filedTopicId !== null) return { kind: "topic", id: note.filedTopicId };
  if (note.filedEpicId !== null) return { kind: "epic", id: note.filedEpicId };
  if (note.filedQuestionId === null) return { kind: "dismissed" };
  return { kind: note.answersId === note.filedQuestionId ? "answered" : "asked", id: note.filedQuestionId };
}

export type QuestionStatus = "open" | "answered" | "dropped";

/** What someone outside the work must answer. */
export interface Question extends Stamp {
  id: number;
  projectId: number;
  owner: Owner;
  text: string;
  askedTo: ContactRef | null;
  /** The day the answer is expected. */
  expectedOn: IsoDate | null;
  status: QuestionStatus;
  /** Kept when the question is reopened. */
  answer: string | null;
  resolvedAt: number | null;
  resolvedBy: Author | null;
  /** The Decision entry logged with the answer. */
  decisionEntryId: number | null;
  position: number;
  createdBy: Author;
}

/** Where a record sits: its project, and the epic it is in or is. */
export interface Place {
  projectId: number;
  epicId: number | null;
}

/** Where a contact lives: all projects (both null), one project, or one of its epics. */
export interface ContactLevel {
  projectId: number | null;
  epicId: number | null;
}

export const ALL_PROJECTS: ContactLevel = { projectId: null, epicId: null };

export const sameLevel = (a: ContactLevel, b: ContactLevel) => a.projectId === b.projectId && a.epicId === b.epicId;

/** Whether a contact at `level` can be named from `place`: from its level and below. */
export const isVisible = (level: ContactLevel, place: Place) =>
  level.projectId === null ||
  (level.projectId === place.projectId && (level.epicId === null || level.epicId === place.epicId));

/** The narrowest level that sees everything both see. */
export function joinLevels(a: ContactLevel, b: ContactLevel): ContactLevel {
  if (sameLevel(a, b)) return a;
  return a.projectId === b.projectId ? { projectId: a.projectId, epicId: null } : ALL_PROJECTS;
}

/** `all projects`, `P-2`, `E-3`. */
export function levelName({ projectId, epicId }: ContactLevel): string {
  if (epicId !== null) return shortId("epic", epicId);
  return projectId === null ? "all projects" : shortId("project", projectId);
}

/** A person work is asked of or reported to. */
export interface Contact extends Stamp {
  id: number;
  level: ContactLevel;
  name: string;
  jobTitle: string | null;
  company: string | null;
  /** How to address them. */
  addressNote: string | null;
  createdBy: Author;
  /** The contact this one was merged into; it is then in the trash. */
  mergedInto: number | null;
}

export interface ContactSummary {
  contact: Contact;
  /** Open items naming them: questions, reports still to make, notes. */
  open: number;
  /** The newest write of a record naming them, 0 when none. */
  lastNamed: number;
}

/** A live record that names a contact. */
export interface ContactUse {
  record: RecordRef;
  place: Place;
  /** The record's title, or its text when it has none. */
  title: string;
  field: "asked" | "report_to" | "participant";
}

/** A contact widened to another level so that a moved record still sees it. */
export interface Lift {
  contactId: number;
  from: ContactLevel;
  to: ContactLevel;
  /** The record that needed it. */
  record: RecordRef;
}

/** The human's own name and job title. */
export interface Profile {
  name: string | null;
  jobTitle: string | null;
}

/** The icons a folder may be given besides the automatic one (ADR 0011). */
export const FOLDER_ICONS = [
  "folder-open",
  "folder-git-2",
  "git-branch",
  "code",
  "book-open",
  "package",
  "server",
  "globe",
  "smartphone",
  "database",
  "flask-conical",
  "palette",
] as const;
export type FolderIcon = (typeof FOLDER_ICONS)[number];

/** What Claude Code may do with git in a folder: when asked, commit by itself, or commit and push. */
export const COMMIT_MODES = ["manual", "commit", "push"] as const;
export type CommitMode = (typeof COMMIT_MODES)[number];

export interface Folder extends Stamp {
  id: number;
  projectId: number;
  owner: Owner;
  /** Absolute and canonical (ADR 0008). */
  path: string;
  position: number;
  /** Empty: the last segment of the path (`folderName`). */
  name: string;
  /** Empty: automatic. */
  icon: FolderIcon | "";
  commitMode: CommitMode;
  /** Commits carry the user's name alone; null follows the default in Settings. */
  commitAsUser: boolean | null;
  commitOnDefault: boolean;
}

/** The name shown: the user's, else the last segment of the path. */
export const folderName = (folder: Pick<Folder, "name" | "path">) =>
  folder.name ||
  folder.path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1) ||
  folder.path;

/** A folder as a page sees it. */
export interface VisibleFolder {
  folder: Folder;
  /** The level it belongs to, and is edited at. */
  origin: Owner;
  /** Claude Code starts here; at most one is. */
  active: boolean;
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
