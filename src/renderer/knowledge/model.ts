/** Knowledge as its pages show it (docs/design/components-knowledge.md 5; ADR 0015), without a window. */
import type { Flag } from "../../core/agent/git-flags.ts";
import type {
  Author,
  KbChange,
  KbEntry,
  KbKind,
  KbKindRefusal,
  KbRevisionSummary,
  KbSummary,
  Level,
  Owner,
  ProjectTree,
  Status,
} from "../../core/model.ts";
import { importId, isAgent, ownerId, shortId } from "../../core/model.ts";
import type { KbFound } from "../../core/store/kb-page.ts";
import { fold } from "../../core/text.ts";
import type { Translate } from "../../shared/i18n/index.ts";
import { MEMORY_BODY_MAX } from "../../shared/limits.ts";

/** `T-12` or a level, compared. */
export const sameOwner = (a: Owner, b: Owner) => ownerId(a) === ownerId(b);

// ---- why an entry is to check ----

/** A file reason names its first file and counts the others. */
export type Reason =
  | { kind: "conflict" | "duplicate"; id: number }
  | { kind: "file_gone" | "file_changed"; file: string; more: number }
  | { kind: "branch_gone" | "branch_merged"; branch: string }
  | { kind: "folder_removed" }
  | { kind: "topic_closed"; status: Status }
  | { kind: "old"; days: number };

/** Most telling first. */
const RANK: Reason["kind"][] = [
  ...(["conflict", "file_gone", "branch_gone", "file_changed", "branch_merged"] as const),
  ...(["duplicate", "folder_removed", "topic_closed", "old"] as const),
];
const rank = (reason: Reason | undefined) => (reason ? RANK.indexOf(reason.kind) : RANK.length);

export function reasonsOf(flags: readonly Flag[]): Reason[] {
  const found: Reason[] = [];
  for (const flag of flags) {
    switch (flag.kind) {
      case "file_gone":
      case "file_changed": {
        const same = found.find((one) => one.kind === flag.kind);
        if (same && "more" in same) same.more++;
        else found.push({ kind: flag.kind, file: flag.detail, more: 0 });
        break;
      }
      case "branch_gone":
      case "branch_merged":
        found.push({ kind: flag.kind, branch: flag.detail });
        break;
      default:
        found.push(flag);
    }
  }
  return found.sort((a, b) => rank(a) - rank(b));
}

const nameOf = (path: string) => path.split(/[\\/]/).at(-1) ?? path;

export function reasonText(t: Translate, reason: Reason): string {
  switch (reason.kind) {
    case "conflict":
    case "duplicate":
      return t(`kb.reason.${reason.kind}`, { id: shortId("kb", reason.id) });
    case "file_gone":
    case "file_changed": {
      const { kind, more } = reason;
      const file = nameOf(reason.file);
      return more === 0 ? t(`kb.reason.${kind}`, { file }) : t(`kb.reason.${kind}_more`, { file, n: more });
    }
    case "branch_gone":
    case "branch_merged":
      return t(`kb.reason.${reason.kind}`, { branch: reason.branch });
    case "folder_removed":
      return t("kb.reason.folder_removed");
    case "topic_closed":
      return t(reason.status === "dropped" ? "kb.reason.topic_dropped" : "kb.reason.topic_done");
    case "old":
      return t("kb.reason.old", { days: Math.max(0, reason.days) });
  }
}

/** Marking the entry as still true settles it. */
const verifyClears = ({ kind }: Reason) => kind === "old" || kind === "file_changed" || kind === "file_gone";

// ---- the one notice of an entry ----

export type EntryNotice =
  | { kind: "superseded"; by: number | null; at: number }
  | { kind: "retired"; by: Author; at: number; reason: string | null }
  | { kind: "conflict" | "duplicate"; id: number }
  | { kind: "reasons"; reasons: Reason[]; action: "verify" | "move_up" | "retire" };

/** `above`: where what a closed topic knows moves up to. */
export function noticeOf(
  entry: Pick<KbEntry, "state" | "supersededBy" | "updatedAt" | "updatedBy">,
  history: readonly KbRevisionSummary[],
  reasons: Reason[],
  above: Owner | null,
): EntryNotice | null {
  const newest = (change: KbChange) => history.find((one) => one.change === change);
  if (entry.state === "superseded") {
    return { kind: "superseded", by: entry.supersededBy, at: newest("superseded")?.createdAt ?? entry.updatedAt };
  }
  if (entry.state === "retired") {
    const { author = entry.updatedBy, createdAt = entry.updatedAt, section = null } = newest("retired") ?? {};
    return { kind: "retired", by: author, at: createdAt, reason: section || null };
  }
  // A pair asks for a choice: it is shown before what only wants a look.
  for (const kind of ["conflict", "duplicate"] as const) {
    const pair = reasons.find((one) => one.kind === kind);
    if (pair && "id" in pair) return { kind, id: pair.id };
  }
  if (reasons.length === 0) return null;
  const closed = above !== null && reasons.some(({ kind }) => kind === "topic_closed");
  return { kind: "reasons", reasons, action: reasons.some(verifyClears) ? "verify" : closed ? "move_up" : "retire" };
}

/** The older one survives a merge, so the action names its direction. */
export function mergeOf(t: Translate, id: number, other: number) {
  const params = { id: shortId("kb", other) };
  return id < other
    ? { survivor: id, other, label: t("kb.merge_here", params) }
    : { survivor: other, other: id, label: t("kb.merge_into_id", params) };
}

// ---- a document or a memory ----

export const otherKind = (kind: KbKind): KbKind => (kind === "memory" ? "document" : "memory");

/** Why an entry keeps its kind for now, in the menus that would change it. */
export function kindRefusalText(t: Translate, refusal: KbKindRefusal): string {
  switch (refusal.why) {
    case "too_long":
      return t("kb.kind.too_long", { max: MEMORY_BODY_MAX, n: refusal.length });
    case "branch":
      return t("kb.kind.branch");
    case "pair":
      return t("kb.kind.pair", { id: shortId("kb", refusal.id) });
  }
}

// ---- the list ----

/** What alone is listed: what has a reason to check, or what is no longer live. */
export type Chip = "to_check" | "inactive";

export interface Filters {
  level: Level | null;
  kind: KbKind | null;
  /** `agents`: whichever of them wrote it. */
  author: Author | "agents" | null;
  chip: Chip | null;
}
export const NO_FILTERS: Filters = { level: null, kind: null, author: null, chip: null };

export const keeps = ({ level, kind, author }: Filters, entry: KbSummary) =>
  (level === null || entry.owner.level === level) &&
  (kind === null || entry.kind === kind) &&
  (author === null || (author === "agents" ? isAgent(entry.createdBy) : entry.createdBy === author));

export interface Row {
  entry: KbSummary;
  /** Around the words searched for. */
  snippet: string | null;
}
export interface Group {
  /** Null under a chip: its rows are in its own order. */
  owner: Owner | null;
  rows: Row[];
}

/** Ordered by the most telling reason, then what was checked longest ago. */
export function toCheck(entries: readonly KbSummary[], reasons: ReadonlyMap<number, Reason[]>): KbSummary[] {
  const first = ({ id }: KbSummary) => rank(reasons.get(id)?.[0]);
  return entries
    .filter(({ id }) => reasons.get(id)?.length)
    .sort((a, b) => first(a) - first(b) || a.verifiedAt - b.verifiedAt || a.id - b.id);
}

/**
 * No row leaves under the reader: those listed stay in their place, and one
 * that comes late goes after the row it follows in `fresh`.
 */
export function keepListed(listed: readonly number[], fresh: readonly number[]): number[] {
  const rows = [...listed];
  for (const [i, id] of fresh.entries()) {
    if (rows.includes(id)) continue;
    const before = fresh.slice(0, i).findLast((one) => rows.includes(one));
    rows.splice(before === undefined ? 0 : rows.indexOf(before) + 1, 0, id);
  }
  return rows;
}

/** The order they came in stays within a kind. */
const documentsFirst = (rows: Row[]) => rows.toSorted((a, b) => Number(isMemory(a)) - Number(isMemory(b)));
const isMemory = ({ entry }: Row) => entry.kind === "memory";

const WIDEST_FIRST: Level[] = ["project", "epic", "topic"];

/** `entries`: those of the chip in its order, else the live ones. `found`: null when nothing is searched for. */
export function groupsOf(
  entries: readonly KbSummary[],
  filters: Filters,
  query: string,
  found: readonly KbFound[] | null,
): Group[] {
  const kept = entries.filter((entry) => keeps(filters, entry));
  let rows: Row[];
  if (!found) rows = kept.map((entry) => ({ entry, snippet: null }));
  else if (filters.chip === null) {
    const byId = new Map(kept.map((entry) => [entry.id, entry]));
    rows = found.flatMap(({ id, snippet }) => {
      const entry = byId.get(id);
      return entry ? [{ entry, snippet }] : [];
    });
  } else {
    const snippets = new Map(found.map(({ id, snippet }) => [id, snippet]));
    const typed = fold(query.trim());
    rows = kept.flatMap((entry) => {
      const snippet = snippets.get(entry.id) ?? null;
      // One that is no longer live is not in the index.
      const named = entry.state !== "live" && fold(`${entry.title}\n${entry.summary}`).includes(typed);
      return snippet !== null || named ? [{ entry, snippet }] : [];
    });
  }
  if (filters.chip !== null) return rows.length > 0 ? [{ owner: null, rows }] : [];
  const byOwner = [...Map.groupBy(rows, ({ entry }) => ownerId(entry.owner)).values()];
  return byOwner
    .flatMap((own) => (own[0] ? [{ owner: own[0].entry.owner, rows: found ? own : documentsFirst(own) }] : []))
    .sort((a, b) => WIDEST_FIRST.indexOf(a.owner.level) - WIDEST_FIRST.indexOf(b.owner.level));
}

/** An excerpt cut at the words found, which are between two marks (`SNIPPET_OPEN` and `SNIPPET_CLOSE`). */
export function excerptRuns(snippet: string): { text: string; found: boolean }[] {
  const [first = "", ...matches] = snippet.split("\u0002");
  const runs = [{ text: first, found: false }];
  for (const match of matches) {
    const [word = "", after = ""] = match.split("\u0003");
    runs.push({ text: word, found: true }, { text: after, found: false });
  }
  return runs.filter(({ text }) => text !== "");
}

// ---- where an entry comes from ----

export type Provenance =
  /** It changed since. */
  | { kind: "written"; by: Author; at: number }
  /** The topic Claude Code worked on. */
  | { kind: "from"; topicId: number }
  | { kind: "branch"; branch: string }
  /** Marked as still true, and not written since. */
  | { kind: "checked"; by: Author; at: number };

const ASSERTS = new Set<KbChange>([
  ...([
    "created",
    "created_from_file",
    "edited",
    "replaced_section",
    "appended_section",
    "checked",
    "unchecked",
  ] as const),
  ...(["restored", "merged", "verified"] as const),
]);

/** Only what the line of facts does not say already. `defaults`: branches that need no saying. */
export function provenanceOf(
  entry: KbEntry,
  history: readonly KbRevisionSummary[],
  defaults: readonly string[],
): Provenance[] {
  const found: Provenance[] = [];
  const { rev, createdBy, createdAt, createdTopicId, owner, contextBranch, verifiedBy, verifiedAt } = entry;
  if (rev > 1) found.push({ kind: "written", by: createdBy, at: createdAt });
  if (createdTopicId !== null && !(owner.level === "topic" && owner.id === createdTopicId)) {
    found.push({ kind: "from", topicId: createdTopicId });
  }
  const branch = history.at(-1)?.branch;
  if (contextBranch === null && branch && !defaults.includes(branch)) found.push({ kind: "branch", branch });
  if (history.find(({ change }) => ASSERTS.has(change))?.change === "verified") {
    found.push({ kind: "checked", by: verifiedBy, at: verifiedAt });
  }
  return found;
}

/** The topic of the session that wrote a revision, when it is known. `live`: those running now. */
export function sessionTopic(
  session: string | null,
  { createdSession, createdTopicId }: Pick<KbEntry, "createdSession" | "createdTopicId">,
  live: Record<string, string>,
): string | null {
  if (session === null) return null;
  if (Object.hasOwn(live, session)) return live[session] ?? null;
  return session === createdSession && createdTopicId !== null ? shortId("topic", createdTopicId) : null;
}

export const sessionText = (t: Translate, topic: string | null) =>
  topic === null ? t("kb.session.any") : t("kb.session.on", { topic });

export function changeText(
  t: Translate,
  { change, section }: KbRevisionSummary,
  kind: KbKind,
  /** The import that wrote it, while it is known here. */
  from?: number,
): string {
  const named = section ?? "";
  switch (change) {
    case "replaced_section":
    case "appended_section":
      return t("history.replaced", { name: named });
    case "created":
      return t(`history.created.${kind}`);
    case "created_from_file":
      return t(`history.from_file.${kind}`);
    case "verified":
      return t(`history.verified.${kind}`);
    case "superseded":
      return t(`history.superseded.${kind}`, { id: named });
    case "retired":
      return named ? t(`history.retired_reason.${kind}`, { reason: named }) : t(`history.retired.${kind}`);
    case "made_live":
      return t(`history.made_live.${kind}`);
    case "import":
      return from === undefined ? t("history.import_gone") : t("history.import", { id: importId(from) });
    case "checked":
    case "unchecked":
      return t(`history.${change}`, { item: named });
    case "merged":
      return t("history.merged", { id: named });
    case "to_memory":
    case "to_document":
      return t(`history.${change}`);
    default:
      return t(`history.edited.${kind}`);
  }
}

/** Its text can be made current again: a change of state alone has the text of the revision before. */
export const restorable = ({ change }: KbRevisionSummary) =>
  !(["verified", "superseded", "retired", "made_live", "to_memory", "to_document"] as KbChange[]).includes(change);

// ---- where an entry can go ----

/** Whether an agent at one of the two levels sees both. */
export function sharesScope(a: Owner, b: Owner, epicOf: (topicId: number) => number | null): boolean {
  const holds = (wide: Owner, narrow: Owner) =>
    wide.level === "project" || (wide.level === "epic" && narrow.level === "topic" && epicOf(narrow.id) === wide.id);
  return sameOwner(a, b) || holds(a, b) || holds(b, a);
}

/** The other levels of a project: itself, its epics, then its topics, each with what is above it. */
export function moveTargets(tree: ProjectTree, current: Owner): { owner: Owner; title: string; path: string }[] {
  const { title } = tree.project;
  const topic = (path: string) => (one: { id: number; title: string }) => ({
    ...{ owner: { level: "topic", id: one.id } as const, title: one.title, path },
  });
  return [
    { owner: { level: "project", id: tree.project.id } as const, title, path: "" },
    ...tree.epics.map(({ epic }) => ({
      owner: { level: "epic", id: epic.id } as const,
      title: epic.title,
      path: title,
    })),
    ...tree.looseTopics.map(topic(title)),
    ...tree.epics.flatMap(({ epic, topics }) => topics.map(topic(`${title} / ${epic.title}`))),
  ].filter(({ owner }) => !sameOwner(owner, current));
}

/** A long path by its start and its end, which say the most. */
export function middleOut(path: string, max: number): string {
  if (path.length <= max) return path;
  const end = Math.ceil((max - 1) * 0.6);
  return `${path.slice(0, max - 1 - end)}…${path.slice(-end)}`;
}

// ---- the difference of two revisions ----

export interface Line {
  kind: "added" | "removed" | "context";
  text: string;
  before?: number;
  after?: number;
}

/** Past this many lines on a side, comparing them costs more than it says. */
const COMPARED = 4_000;

/** What changed between two texts, by the longest run of lines they share. */
export function lineDiff(before: string, after: string): Line[] {
  const cut = (text: string) => (text ? text.replace(/\r?\n$/, "").split(/\r?\n/) : []);
  const [a, b] = [cut(before), cut(after)];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const [n, m] = [a.length - start - end, b.length - start - end];
  const lines: Line[] = [];
  let [i, j] = [0, 0];
  const same = () => lines.push({ kind: "context", text: a[i] ?? "", before: ++i, after: ++j });
  const removed = () => lines.push({ kind: "removed", text: a[i] ?? "", before: ++i });
  const added = () => lines.push({ kind: "added", text: b[j] ?? "", after: ++j });
  while (i < start) same();
  if (n <= COMPARED && m <= COMPARED) {
    // common[x][y]: how many lines the ends from x and from y share.
    const width = m + 1;
    const common = new Uint16Array((n + 1) * width);
    const at = (x: number, y: number) => common[x * width + y] ?? 0;
    for (let x = n - 1; x >= 0; x--) {
      for (let y = m - 1; y >= 0; y--) {
        common[x * width + y] =
          a[start + x] === b[start + y] ? at(x + 1, y + 1) + 1 : Math.max(at(x + 1, y), at(x, y + 1));
      }
    }
    while (i < start + n && j < start + m) {
      if (a[i] === b[j]) same();
      else if (at(i - start + 1, j - start) >= at(i - start, j - start + 1)) removed();
      else added();
    }
  }
  while (i < start + n) removed();
  while (j < start + m) added();
  while (i < a.length) same();
  return lines;
}

// ---- the text being written ----

export const SUMMARY_MAX = 120;

export interface Draft {
  title: string;
  summary: string;
  body: string;
  /** The revision it was typed over; null in a draft of before 0.8. */
  base: number | null;
}

export const draftOf = ({ title, summary, body, base }: Draft) => JSON.stringify([title, summary, body, base]);

/** The form the Rust app kept, so that what it left opens too. */
export function readDraft(raw: string): Draft | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return null;
    const [title, summary, body, base = null] = value;
    if (![title, summary, body].every((text) => typeof text === "string")) return null;
    return { title, summary, body, base: Number.isSafeInteger(base) ? base : null };
  } catch {
    return null;
  }
}

/** What a text that lost its editor becomes in the inbox. */
export function draftAsNote(raw: string): string {
  const draft = readDraft(raw);
  if (!draft) return raw;
  return [draft.title, draft.summary, draft.body]
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n\n");
}

export const sameText = (a: Omit<Draft, "base">, b: Omit<Draft, "base">) =>
  a.title.trim() === b.title.trim() && a.summary.trim() === b.summary.trim() && a.body.trimEnd() === b.body.trimEnd();
