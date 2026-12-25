/**
 * Domain types: plain data that crosses to the renderer as it is. Ids are the
 * integer keys of the database; people and agents see them with a prefix
 * (`T-42`, `shortId`). The identity that survives export is the UUID.
 */
import type { ProjectLink } from "../shared/project-links.ts";
import { PROVIDERS, type Provider } from "../shared/providers.ts";
import type { IsoDate } from "./date.ts";

/** The user, or the agent that wrote it. The columns that hold one are plain text: a new provider needs no migration. */
export type Author = "human" | Provider;
export const AUTHORS: readonly Author[] = ["human", ...PROVIDERS];
export const isAgent = (author: Author): author is Provider => author !== "human";

export const STATUSES = ["draft", "planned", "active", "blocked", "done", "dropped"] as const;
export type Status = (typeof STATUSES)[number];
export const isOpen = (status: Status) => status !== "done" && status !== "dropped";

/** How much a topic matters, or how grave what it tells is: the word is each person's to use. The first one comes first. */
export const PRIORITIES = ["critical", "high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];
/** To sort by: a topic without one comes last. */
export const priorityRank = (priority: Priority | null) =>
  priority === null ? PRIORITIES.length : PRIORITIES.indexOf(priority);

export type EntryKind = "progress" | "decision" | "discussion" | "system";

/** What a system entry records; a newer build's event reads as "unknown". */
export type EventKind =
  | "created"
  | "status"
  | "moved"
  | "state"
  | "restored"
  | "edited"
  | "due"
  | "priority"
  | "report"
  | "reported"
  /** By an import (ADR 0020): `old` is its source, `new` its UUID. */
  | "import_created"
  | "import_updated"
  | "unknown";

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

/** A row of the trash: a record deleted on its own, or an undone import with all it took. */
export type TrashRef = RecordRef | { kind: "import"; id: number };

export const importId = (id: number) => `I-${id}`;
export function parseImportId(text: string): number | null {
  const m = /^I-([1-9]\d{0,14})$/i.exec(text.trim());
  return m ? Number(m[1]) : null;
}

export const refId = (ref: TrashRef) => (ref.kind === "import" ? importId(ref.id) : shortId(ref.kind, ref.id));
export const ownerId = (owner: Owner) => shortId(owner.level, owner.id);

/** `T-42`, `E-7` or `P-1`; the letter is required. */
export function parseOwner(text: string): Owner | null {
  for (const level of ["topic", "epic", "project"] as const) {
    const id = text.includes("-") ? parseShortId(level, text) : null;
    if (id !== null) return { level, id };
  }
  return null;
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
  links: ProjectLink[];
}

export interface Epic extends Omit<Project, "links"> {
  projectId: number;
  state: string;
  report: Report;
}

export interface Topic extends Epic {
  epicId: number | null;
  status: Status;
  priority: Priority | null;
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
  priority: Priority | null;
  position: number;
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

/** Without a list of them all: each tab asks. */
export function topicIn(trees: ProjectTree[], id: number): TopicSummary | undefined {
  for (const { looseTopics, epics } of trees) {
    for (const topics of [looseTopics, ...epics.map((group) => group.topics)]) {
      const found = topics.find((topic) => topic.id === id);
      if (found) return found;
    }
  }
  return undefined;
}

/** All its topics, in the tree's order. */
export const topicsOf = ({ looseTopics, epics }: ProjectTree): TopicSummary[] => [
  ...looseTopics,
  ...epics.flatMap(({ topics }) => topics),
];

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
  /** Their e-mail address, which is their account in Teams. Never given to an agent. */
  email: string | null;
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

// ---- knowledge (ADR 0007, 0015) ----

export type KbKind = "document" | "memory";

/** Only live entries are listed and searched; the others are read by id. */
export type KbState = "live" | "superseded" | "retired";

/** Why an entry cannot take the other kind now. */
export type KbKindRefusal =
  /** A document with more characters than a memory holds. */
  | { why: "too_long"; length: number }
  /** A memory of a branch: a document has none. */
  | { why: "branch" }
  /** A memory in an open pair with this entry. */
  | { why: "pair"; id: number };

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
  /** A document made a memory, or a memory a document; the text is the same. */
  | "to_memory"
  | "to_document"
  /** Written by an import. */
  | "import"
  /** A task of the text, by a click where it is read. */
  | "checked"
  | "unchecked"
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

// ---- the trash (ADR 0006, data.md request 30) ----

/** When a row of the trash goes for good. */
export type Leaves =
  /** At the first daily maintenance from this time on. */
  | { kind: "on"; at: number }
  /** Never while something live is under it. */
  | { kind: "holdsLive" }
  /** A contact: never while this many records name it, live or trashed. */
  | { kind: "named"; by: number };

/** What was deleted on its own; what went with it is not listed. */
export interface TrashItem {
  record: TrashRef;
  /** Null for a contact or a vault entry of all projects. */
  projectId: number | null;
  /** Title, or the start of the text. */
  label: string;
  deletedAt: number;
  deletedBy: Author;
  leaves: Leaves;
  /** A contact: how many records name it, live or trashed. */
  named: number;
  /**
   * The rows of the trash it is under, the nearest first: it cannot be
   * restored before the last one, and goes with any of them. An import also
   * waits for an undone import it adds to, which does not take it.
   */
  above: TrashRef[];
  /** The title of the last one of `above`; null for an import, which its id names. */
  parentLabel: string | null;
  /** Of an undone import only. */
  import?: TrashedImport;
}

/** What the row of an undone import says beyond any other row's. */
export interface TrashedImport {
  /** Its project's title, also when the project is in the trash with it. */
  projectTitle: string;
  /** What a restore brings back, without the folder it linked and Acta's own timeline events. */
  records: number;
  counts: TrashCounts;
  /** Rows deleted on their own that are under it: it is not deleted for good by hand without them. */
  separate: TrashRef[];
  /** The import that has imported the same things since: this one cannot come back before that one is undone. */
  rebound: number | null;
}

/** Records in the trash by kind; knowledge is memories and documents. */
export type TrashCounts = Partial<Record<Exclude<RecordKind, "kb"> | "memory" | "document", number>>;

// ---- imports by Claude Code (ADR 0020) ----

/** What an import writes, in the order it is counted. */
export const IMPORT_KINDS = [
  ...(["project", "epic", "topic", "question", "note", "contact", "memory", "document", "entry"] as const),
];
export type ImportKind = (typeof IMPORT_KINDS)[number];
export type ImportCounts = Partial<Record<ImportKind, number>>;

export const recordOfImport = (kind: ImportKind, id: number): RecordRef => ({
  kind: kind === "memory" || kind === "document" ? "kb" : kind,
  id,
});

/** One write of an import. */
export interface ImportPart {
  part: number;
  session: string | null;
  source: string;
  writtenAt: number;
  created: ImportCounts;
  updated: ImportCounts;
  /** Values left alone: changed in Acta since. */
  kept: number;
}

export interface Import {
  id: number;
  uuid: string;
  projectId: number;
  author: Author;
  createdAt: number;
  writtenAt: number;
  createdProject: boolean;
  /** The folder it linked, until it is deleted for good, and the path it had. */
  folderId: number | null;
  folderPath: string | null;
  keepMemory: boolean;
  /** What it added to the folder's Claude Code settings. */
  settings: string[];
  seenAt: number | null;
  noticeClosedAt: number | null;
  undoneAt: number | null;
  undoneBy: Author | null;
  parts: ImportPart[];
}

/** All parts together. */
export function importCounts({ parts }: Pick<Import, "parts">, what: "created" | "updated"): ImportCounts {
  const counts: ImportCounts = {};
  for (const kind of IMPORT_KINDS) {
    const n = parts.reduce((sum, part) => sum + (part[what][kind] ?? 0), 0);
    if (n > 0) counts[kind] = n;
  }
  return counts;
}

/** The parts' sources, each once, in order. */
export const importSources = ({ parts }: Pick<Import, "parts">) => [...new Set(parts.map((part) => part.source))];

// ---- attached files (ADR 0012) ----

/** What holds files: a note, an entry, or the description of a topic or an epic. */
export type AttachOwner = RecordRef & { kind: "note" | "entry" | "topic" | "epic" };

export type FileKind = "image" | "pdf" | "text" | "other";

export interface Attachment extends Stamp {
  id: number;
  projectId: number;
  owner: AttachOwner;
  name: string;
  /** SHA-256 of its content: what a thumbnail is kept by. */
  hash: string;
  size: number;
  mediaType: string;
  kind: FileKind;
  pixels: { width: number; height: number } | null;
  position: number;
  /** The note a filing took it from. */
  movedFromNoteId: number | null;
  createdBy: Author;
  /** Contents it had before are kept. */
  versioned: boolean;
}

/** Content a file had before a change. */
export interface AttachmentVersion {
  id: number;
  size: number;
  replacedAt: number;
  replacedBy: Author;
}

// ---- meeting transcripts (ADR 0016) ----

/** What came out of a transcript; `record` is null when this database does not have it. */
export interface TranscriptOutput {
  kind: string;
  uuid: string;
  record: RecordRef | null;
}

/** A transcript without its text. */
export interface Transcript extends Stamp {
  id: number;
  projectId: number;
  owner: Owner;
  title: string;
  metOn: IsoDate | null;
  /** The imported file's name, empty when pasted. */
  source: string;
  lines: number;
  chars: number;
  processedAt: number | null;
  processedBy: Author | null;
  outputs: TranscriptOutput[];
  participants: ContactRef[];
  createdBy: Author;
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
