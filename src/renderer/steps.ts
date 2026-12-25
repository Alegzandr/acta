/** What undoes and redoes each change of the app: commands, and what must still be so for them to run. */
import type { Api, commands, queries } from "../core/api.ts";
import type { PageRules } from "../core/claude/commit-rules.ts";
import type { IsoDate } from "../core/date.ts";
import type {
  Author,
  Contact,
  Entry,
  Folder,
  KbKind,
  KbPairKind,
  KbPairState,
  Note,
  Owner,
  Priority,
  Question,
  RecordRef,
  Report,
  Status,
  Transcript,
} from "../core/model.ts";
import type { ContactPatch, ContactTies, MergeTrace } from "../core/store/people.ts";
import type { TaskText } from "../core/store/ticks.ts";
import type { TranscriptPatch } from "../core/store/transcripts.ts";
import { type Tick, tickedLine } from "../core/tasks.ts";
import type { Expect, Step } from "../core/undo.ts";
import type { VaultAccess } from "../core/vault/model.ts";
import type { ProjectLink } from "../shared/project-links.ts";
import type { Change } from "./undo.ts";

/** Both ways are steps of the store. */
export interface DataChange extends Change {
  undo: Step;
  redo: Step;
}

type Query = keyof typeof queries;
type Command = keyof typeof commands;
type Arg<N extends keyof Api> = Parameters<Api[N]>[1];
type Partly<T> = T extends object ? { [K in keyof T]?: Partly<T[K]> } : T;

const so = <N extends Query>(query: N, args: Arg<N>, is: Partly<ReturnType<Api[N]>>): Expect => ({ query, args, is });
const run = <N extends Command>(name: N, args: Arg<N>) => ({ name, args });

type Calls = Step["calls"];
/** Between two states: each way expects the other. */
const between = (
  projectId: number | null,
  before: { is: Expect[]; back: Calls },
  after: { is: Expect[]; back: Calls },
): DataChange => ({
  projectId,
  undo: { expect: after.is, calls: before.back },
  redo: { expect: before.is, calls: after.back },
});

const ownerIs = ({ level, id }: Owner, is: { title?: string; description?: string; dueOn?: IsoDate | null }) =>
  so(`records.${level}`, { id }, is);

const update = ({ level, id }: Owner, patch: { title: string }) =>
  level === "topic"
    ? run("records.updateTopic", { id, patch })
    : level === "epic"
      ? run("records.updateEpic", { id, patch })
      : run("records.updateProject", { id, patch });

export function titleChange(projectId: number, owner: Owner, from: string, to: string): DataChange {
  const side = (title: string) => ({ is: [ownerIs(owner, { title })], back: [update(owner, { title })] });
  return between(projectId, side(from), side(to));
}

export function textChange(
  projectId: number,
  owner: Owner,
  field: "description" | "state",
  from: string,
  to: string,
): DataChange {
  const side = (text: string, base: string) => ({
    is: [so(`records.${owner.level}`, { id: owner.id }, { [field]: text.trim() })],
    back: [run("records.saveText", { owner, field, text, base })],
  });
  return between(projectId, side(from, to), side(to, from));
}

/** One character of the text: what else was written in it since stays. Where several tasks say the same, it is refused then. */
export function tickChange(projectId: number, of: TaskText, tick: Tick): DataChange {
  const back: Tick = { ...tick, was: tickedLine(tick), checked: !tick.checked };
  const step = (one: Tick): Step => ({
    expect: [so("tasks.canTick", { of, tick: one }, true)],
    calls: [run("tasks.tick", { of, tick: one })],
  });
  return { projectId, undo: step(back), redo: step(tick) };
}

export function statusChange(projectId: number, id: number, from: Status, to: Status): DataChange {
  const side = (status: Status) => ({
    is: [so("records.topic", { id }, { status })],
    back: [run("records.updateTopic", { id, patch: { status } })],
  });
  return between(projectId, side(from), side(to));
}

export function priorityChange(projectId: number, id: number, from: Priority | null, to: Priority | null): DataChange {
  const side = (priority: Priority | null) => ({
    is: [so("records.topic", { id }, { priority })],
    back: [run("records.updateTopic", { id, patch: { priority } })],
  });
  return between(projectId, side(from), side(to));
}

export function epicChange(projectId: number, id: number, from: number | null, to: number | null): DataChange {
  const side = (epicId: number | null) => ({
    is: [so("records.topic", { id }, { epicId })],
    back: [run("records.updateTopic", { id, patch: { epicId } })],
  });
  return between(projectId, side(from), side(to));
}

export function dueChange(projectId: number, record: Owner, from: IsoDate | null, to: IsoDate | null): DataChange {
  const side = (dueOn: IsoDate | null) => ({
    is: [ownerIs(record, { dueOn })],
    back: [run("records.setDue", { record, dueOn })],
  });
  return between(projectId, side(from), side(to));
}

export function orderChange(projectId: number, record: RecordRef, from: number, to: number): DataChange {
  const side = (index: number) => ({
    is: [so("records.orderIndex", record, index)],
    back: [run("records.reorder", { record, index })],
  });
  return between(projectId, side(from), side(to));
}

export function linksChange(projectId: number, from: ProjectLink[], to: ProjectLink[]): DataChange {
  const side = (links: ProjectLink[]) => ({
    is: [so("records.project", { id: projectId }, { links })],
    back: [run("records.setLinks", { projectId, links })],
  });
  return between(projectId, side(from), side(to));
}

interface TopicPlace {
  epicId: number | null;
  index: number;
}
/** A topic dropped at a place of another epic: one gesture, one step. */
export function placeChange(projectId: number, id: number, from: TopicPlace, to: TopicPlace): DataChange {
  const record = { kind: "topic" as const, id };
  const side = ({ epicId, index }: TopicPlace) => ({
    is: [so("records.topic", { id }, { epicId })],
    back: [run("records.updateTopic", { id, patch: { epicId } }), run("records.reorder", { record, index })],
  });
  return between(projectId, side(from), side(to));
}

type Reporting = RecordRef & { kind: "topic" | "epic" };
const reportIs = ({ kind, id }: Reporting, to: number | null, reported: boolean): Expect => ({
  ...so(`records.${kind}`, { id }, { report: { to: to === null ? null : { id: to }, ...(!reported && { at: null }) } }),
  ...(reported && { isNot: { report: { at: null } } }),
});

export function reportChange(projectId: number, record: Reporting, from: Report, to: number | null): DataChange {
  const side = (contactId: number | null, reported: boolean) => ({
    is: [reportIs(record, contactId, reported)],
    back: [
      run("people.setReportTo", { record, contactId }),
      ...(reported ? [run("people.setReported", { record, reported })] : []),
    ],
  });
  return between(projectId, side(from.to?.id ?? null, from.at !== null), side(to, false));
}

/** Marked as reported to `to`, or no longer. */
export function reportedChange(projectId: number, record: Reporting, to: number, reported: boolean): DataChange {
  const side = (now: boolean) => ({
    is: [reportIs(record, to, now)],
    back: [run("people.setReported", { record, reported: now })],
  });
  return between(projectId, side(!reported), side(reported));
}

export const created = (projectId: number | null, record: RecordRef): DataChange => ({
  projectId,
  undo: { expect: [], calls: [run("trash.delete", record)] },
  redo: { expect: [], calls: [run("trash.restore", record)] },
});

export const deleted = (projectId: number | null, record: RecordRef): DataChange => {
  const { undo, redo } = created(projectId, record);
  return { projectId, undo: redo, redo: undo };
};

/** Several records back from the trash. What was in others goes first when they leave again. */
export const restoredMany = (records: readonly RecordRef[]): DataChange => ({
  projectId: null,
  undo: { expect: [], calls: records.toReversed().map((record) => run("trash.delete", record)) },
  redo: { expect: [], calls: [run("trash.restoreMany", { records: [...records] })] },
});

export function entryChange(projectId: number, before: Entry, after: Pick<Entry, "kind" | "text">): DataChange {
  type Logged = Arg<"timeline.updateEntry">["kind"];
  const side = ({ kind, text }: Pick<Entry, "kind" | "text">) => ({
    is: [so("timeline.entry", { id: before.id }, { kind, text })],
    back: [run("timeline.updateEntry", { id: before.id, kind: kind as Logged, text })],
  });
  return between(projectId, side(before), side(after));
}

/** What a person can change of a question, and nothing a write stamps. */
const questionIs = ({ id, owner, text, askedTo, expectedOn, status, answer }: Question) =>
  so(
    "questions.question",
    { id },
    {
      ...{ owner, text, expectedOn, status, answer },
      askedTo: askedTo && { id: askedTo.id },
    },
  );

export function questionChange(before: Question, after: Question): DataChange {
  const side = (question: Question) => ({ is: [questionIs(question)], back: [run("questions.put", question)] });
  return between(before.projectId, side(before), side(after));
}

export function questionOrder(projectId: number, id: number, from: number, to: number): DataChange {
  const side = (index: number) => ({
    is: [so("questions.index", { id }, index)],
    back: [run("questions.reorder", { id, index })],
  });
  return between(projectId, side(from), side(to));
}

export function noteTextChange({ id, projectId, text: from }: Note, to: string): DataChange {
  const side = (text: string) => ({
    is: [so("notes.note", { id }, { text })],
    back: [run("notes.update", { id, text })],
  });
  return between(projectId, side(from), side(to.trim()));
}

export function noteReportChange({ id, projectId, reportTo }: Note, to: number | null): DataChange {
  const record: RecordRef = { kind: "note", id };
  const side = (contactId: number | null) => ({
    is: [so("notes.note", { id }, { reportTo: contactId === null ? null : { id: contactId } })],
    back: [run("people.setReportTo", { record, contactId })],
  });
  return between(projectId, side(reportTo?.id ?? null), side(to));
}

interface Filing {
  created: RecordRef | null;
  answered: { before: Question; after: Question } | null;
  /** The topic that took the person of the note. */
  carried: { kind: "topic"; id: number } | null;
}

/** Filing: the note goes back to the inbox and what was made of it to the trash, in one step. */
export function filingChange(note: Note, { created: made, answered, carried }: Filing): DataChange {
  const { id, projectId, filedAt } = note;
  // The person of the note, given to a topic that had none.
  const given = carried && note.reportTo ? { record: carried, contactId: note.reportTo.id } : null;
  return {
    projectId,
    undo: {
      expect: [
        so("notes.note", { id }, { filedAt }),
        ...(answered ? [questionIs(answered.after)] : []),
        ...(given ? [reportIs(given.record, given.contactId, false)] : []),
      ],
      calls: [
        run("notes.unfile", { id }),
        ...(answered ? [run("questions.put", answered.before)] : []),
        ...(made ? [run("trash.delete", made)] : []),
        ...(given ? [run("people.setReportTo", { record: given.record, contactId: null })] : []),
      ],
    },
    redo: {
      expect: [
        so("notes.note", { id }, { filedAt: null }),
        ...(answered ? [questionIs(answered.before)] : []),
        ...(given ? [reportIs(given.record, null, false)] : []),
      ],
      calls: [
        ...(made ? [run("trash.restore", made)] : []),
        ...(answered ? [run("questions.put", answered.after)] : []),
        ...(given ? [run("people.setReportTo", given)] : []),
        run("notes.restoreFate", note),
      ],
    },
  };
}

/** Back to the inbox by hand. */
export const unfiled = (note: Note): DataChange => ({
  projectId: note.projectId,
  undo: {
    expect: [so("notes.note", { id: note.id }, { filedAt: null })],
    calls: [run("notes.restoreFate", note)],
  },
  redo: {
    expect: [so("notes.note", { id: note.id }, { filedAt: note.filedAt })],
    calls: [run("notes.unfile", { id: note.id })],
  },
});

/** A contact is seen from several projects: its changes are undone from everywhere. */
export function contactChange(before: Contact, patch: ContactPatch): DataChange {
  const from: ContactPatch = Object.fromEntries(
    Object.keys(patch).map((key) => [key, before[key as keyof ContactPatch]]),
  );
  const side = (values: ContactPatch) => ({
    is: [so("people.contact", { id: before.id }, { ...values, deletedAt: null })],
    back: [run("people.update", { id: before.id, patch: values })],
  });
  return between(null, side(from), side(patch));
}

export function contactMove({ id, level: from }: Contact, to: Contact["level"]): DataChange {
  const side = (level: Contact["level"]) => ({
    is: [so("people.contact", { id }, { level })],
    back: [run("people.move", { id, level })],
  });
  return between(null, side(from), side(to));
}

/** The states are kept by the store, under these names. */
export function vaultChange(projectId: number | null, id: number, from: string, to: string): DataChange {
  const side = (state: string) => ({
    is: [so("vault.stateOf", { id }, state)],
    back: [run("vault.putBack", { id, state })],
  });
  return between(projectId, side(from), side(to));
}

/** Its values, its sites and the rest are left as they are: an undo gives back the access alone. */
export function accessChange(projectId: number | null, id: number, from: VaultAccess, to: VaultAccess): DataChange {
  const side = (access: VaultAccess) => ({
    is: [so("vault.entry", { id }, { access })],
    back: [run("vault.setAccess", { id, access })],
  });
  return between(projectId, side(from), side(to));
}

export const keptApart = (a: number, b: number): DataChange => ({
  projectId: null,
  undo: { expect: [], calls: [run("people.clearDistinct", { a, b })] },
  redo: { expect: [], calls: [run("people.markDistinct", { a, b })] },
});

const contactIs = ({ id, level, jobTitle, company, email, addressNote }: Contact) =>
  so("people.contact", { id }, { level, jobTitle, company, email, addressNote });

interface Merge {
  from: number;
  /** The other contact as it was, and as it is with both. */
  before: Contact;
  after: Contact;
  /** What named each before. */
  ties: { from: ContactTies; into: ContactTies };
  trace: MergeTrace;
}

/** Done again only over the same: what names either since would not come back with the next undo. */
export const merged = ({ from, before, after, ties, trace }: Merge): DataChange => ({
  projectId: null,
  undo: {
    expect: [so("people.contact", { id: from }, { mergedInto: before.id }), contactIs(after)],
    calls: [run("people.unmerge", { from, before, uses: ties.from.uses.map(({ record }) => record), trace })],
  },
  redo: {
    expect: [
      so("people.contact", { id: from }, { deletedAt: null }),
      contactIs(before),
      so("people.ties", { id: from }, ties.from),
      so("people.ties", { id: before.id }, ties.into),
    ],
    calls: [run("people.merge", { from, into: before.id })],
  },
});

// ---- working folders ----

type FolderFields = Pick<Folder, "name" | "icon" | "commitMode" | "commitAsUser" | "commitOnDefault">;

/** Its name, its icon, or how Claude Code commits there. */
export function folderChange(folder: Folder, patch: Partial<FolderFields>): DataChange {
  const { id } = folder;
  const side = (all: FolderFields) => {
    const is = Object.fromEntries(Object.keys(patch).map((key) => [key, all[key as keyof FolderFields]]));
    const { name, icon, commitMode: mode, commitAsUser: asUser, commitOnDefault: onDefault } = all;
    return {
      is: [so("folders.folder", { id }, is)],
      back: [
        ...("name" in patch ? [run("folders.setName", { id, name })] : []),
        ...("icon" in patch ? [run("folders.setIcon", { id, icon })] : []),
        ...("commitMode" in patch ? [run("folders.setCommits", { id, mode, asUser, onDefault })] : []),
      ],
    };
  };
  return between(folder.projectId, side(folder), side({ ...folder, ...patch }));
}

/** Where they are: written back as they were, found or not. */
export function folderPaths(projectId: number | null, moves: { id: number; from: string; to: string }[]): DataChange {
  const side = (way: "from" | "to") => ({
    is: moves.map((move) => so("folders.folder", { id: move.id }, { path: move[way] })),
    back: moves.map((move) => run("folders.restorePath", { id: move.id, path: move[way] })),
  });
  return between(projectId, side("from"), side("to"));
}

/** The folder a page starts in. */
export function activeChange(projectId: number, owner: Owner, from: number | null, to: number): DataChange {
  const side = (folderId: number | null) => ({
    is: [so(`records.${owner.level}`, { id: owner.id }, { activeFolderId: folderId })],
    back: [run("folders.setActive", { owner, folderId })],
  });
  return between(projectId, side(from), side(to));
}

/** How Claude Code commits from this page in a folder it inherits; null as it inherits. */
export function pageCommits(
  projectId: number,
  at: { owner: Owner; folderId: number },
  from: PageRules | null,
  to: PageRules | null,
): DataChange {
  const side = (rules: PageRules | null) => ({
    is: [so("commits.ofPage", at, { own: rules })],
    back: [run("commits.setPageRules", { ...at, rules })],
  });
  return between(projectId, side(from), side(to));
}

const trashed = (kind: RecordRef["kind"], ids: readonly number[]) => ids.map((id) => run("trash.delete", { kind, id }));
const back = (kind: RecordRef["kind"], ids: readonly number[]) => ids.map((id) => run("trash.restore", { kind, id }));

/** `made`: the contacts created with it. */
export const transcriptAdded = (projectId: number, id: number, made: readonly number[]): DataChange => ({
  projectId,
  undo: { expect: [], calls: [...trashed("transcript", [id]), ...trashed("contact", made)] },
  redo: { expect: [], calls: [...back("contact", made), ...back("transcript", [id])] },
});

export function transcriptChange(before: Transcript, patch: TranscriptPatch, made: readonly number[] = []): DataChange {
  const { id, projectId, title, metOn } = before;
  const from: TranscriptPatch = {
    ...(patch.title !== undefined && { title }),
    ...(patch.metOn !== undefined && { metOn }),
    ...(patch.participants && { participants: before.participants.map((contact) => contact.id) }),
  };
  const is = ({ participants, ...rest }: TranscriptPatch) => [
    so(
      "transcripts.transcript",
      { id },
      { ...rest, ...(participants && { participants: participants.map((id) => ({ id })) }) },
    ),
  ];
  const write = (to: TranscriptPatch) => run("transcripts.edit", { id, patch: to });
  return between(
    projectId,
    { is: is(from), back: [write(from), ...trashed("contact", made)] },
    { is: is(patch), back: [...back("contact", made), write(patch)] },
  );
}

/** Marked as not processed by hand. */
export function processedCleared(
  before: Pick<Transcript, "id" | "projectId" | "outputs"> & { processedAt: number; processedBy: Author },
): DataChange {
  const { id, projectId, processedAt, processedBy, outputs } = before;
  const is = (at: number | null) => [so("transcripts.transcript", { id }, { processedAt: at })];
  return between(
    projectId,
    {
      is: is(processedAt),
      back: [run("transcripts.restoreProcessed", { id, at: processedAt, by: processedBy, outputs })],
    },
    { is: is(null), back: [run("transcripts.clearProcessed", { id })] },
  );
}

export function kbMove(projectId: number, id: number, from: Owner, to: Owner): DataChange {
  const side = (owner: Owner) => ({ is: [so("kb.entry", { id }, { owner })], back: [run("kb.move", { id, owner })] });
  return between(projectId, side(from), side(to));
}

export function kbKindChange(projectId: number, id: number, from: KbKind, to: KbKind): DataChange {
  const side = (kind: KbKind) => ({ is: [so("kb.entry", { id }, { kind })], back: [run("kb.setKind", { id, kind })] });
  return between(projectId, side(from), side(to));
}

/** A text saved or restored: undone by the revision before it, which becomes current again. */
export function kbTextChange(projectId: number, id: number, from: number, to: number): DataChange {
  const side = (rev: number) => ({
    is: [so("kb.saysAsAt", { id, rev }, true)],
    back: [run("kb.restoreRevision", { id, rev })],
  });
  return between(projectId, side(from), side(to));
}

export function kbPairChange(
  projectId: number,
  { a, b, kind }: { a: number; b: number; kind: KbPairKind },
  from: KbPairState,
  to: KbPairState,
): DataChange {
  const side = (state: KbPairState) => ({
    is: [so("kb.pairState", { a, b, kind }, state)],
    back: [run("kb.setPairState", { a, b, kind, state })],
  });
  return between(projectId, side(from), side(to));
}
