/**
 * Handing topics over to a colleague (ADR 0006, amendment 2026-12-16): the
 * project's backup, cut down to the topics and whole epics ticked. It is read
 * by Import like any backup, so a second handover updates the first.
 *
 * It carries what belongs to those topics, the epics and the project around
 * them, the knowledge written in them or citing them, and the contacts they
 * name. Never the vault, folders, branches, the trash, the profile, nor
 * anything of another topic: a reference to what is left out is dropped.
 */
import { invalid } from "../error.ts";
import type { Store } from "../store/store.ts";
import { exportFile, versionOf } from "./export.ts";
import type { ExportFile, XStamp } from "./format.ts";
import { namesIn } from "./named.ts";

/** The topics are exactly those listed, even of a whole epic: one created since is not taken. */
export interface Handover {
  projectId: number;
  /** Epics whose own records go too. */
  epics: number[];
  topics: number[];
}

type Uuid = string | null;

const live = <T extends XStamp>(rows: T[]) => rows.filter((row) => row.deleted_at === null);
const uuids = (rows: { uuid: string }[]): ReadonlySet<string> => new Set(rows.map(({ uuid }) => uuid));
const within = (set: ReadonlySet<string>, uuid: Uuid) => uuid !== null && set.has(uuid);
/** `uuid` if it goes too. */
const kept = (set: ReadonlySet<string>, uuid: Uuid): Uuid => (within(set, uuid) ? uuid : null);

function chosen(store: Store, table: "epics" | "topics", projectId: number, ids: number[]): ReadonlySet<string> {
  return uuids(
    store.all(
      `SELECT uuid FROM ${table} WHERE project_id = ? AND deleted_at IS NULL
         AND id IN (SELECT value FROM json_each(?))`,
      projectId,
      JSON.stringify(ids),
    ),
  );
}

export function handoverFile(store: Store, selection: Handover): ExportFile {
  return store.read(() => {
    const { projectId } = selection;
    const wholeEpics = chosen(store, "epics", projectId, selection.epics);
    const topicIds = chosen(store, "topics", projectId, selection.topics);
    if (wholeEpics.size + topicIds.size === 0) throw invalid("nothing is selected to hand over");
    const file = cut(exportFile(store, projectId), wholeEpics, topicIds);
    return { ...file, names: namesIn(store, file), version: versionOf(file) };
  });
}

function cut(all: ExportFile, wholeEpics: ReadonlySet<string>, topicIds: ReadonlySet<string>): ExportFile {
  const topics = all.topics.filter(({ uuid }) => topicIds.has(uuid)).map((t) => ({ ...t, active_folder: null }));
  const epicIds = wholeEpics.union(new Set(topics.flatMap(({ epic }) => epic ?? [])));
  const epics = all.epics.filter(({ uuid }) => epicIds.has(uuid)).map((e) => ({ ...e, active_folder: null }));

  /** What an epic owns itself goes with the whole epic only. */
  const owned = ({ epic, topic }: { epic: Uuid; topic: Uuid }) =>
    topic !== null ? topicIds.has(topic) : within(wholeEpics, epic);

  const entries = live(all.entries).filter(({ topic }) => topicIds.has(topic));
  const entryIds = uuids(entries);
  const questions = live(all.questions)
    .filter(owned)
    .map((q) => ({ ...q, epic: kept(epicIds, q.epic), decision_entry: kept(entryIds, q.decision_entry) }));
  const questionIds = uuids(questions);
  const notes = live(all.notes)
    .filter((n) => owned({ epic: n.filed_epic, topic: n.filed_topic }))
    .map((n) => ({
      ...n,
      filed_epic: kept(epicIds, n.filed_epic),
      filed_entry: kept(entryIds, n.filed_entry),
      answers: kept(questionIds, n.answers),
      filed_question: kept(questionIds, n.filed_question),
    }));
  const noteIds = uuids(notes);
  const transcripts = live(all.transcripts)
    .filter(owned)
    .map((t) => ({ ...t, epic: kept(epicIds, t.epic) }));

  // Also what is written above a topic from it, or cites it.
  const knowledge = live(all.knowledge).filter(
    (k) =>
      owned(k) ||
      (k.topic === null &&
        (k.epic === null || epicIds.has(k.epic)) &&
        (within(topicIds, k.created_topic) ||
          k.links.some((l) => within(topicIds, l.target_uuid) || within(entryIds, l.target_uuid)))),
  );
  const kbIds = uuids(knowledge);
  const carried = topicIds.union(entryIds).union(questionIds).union(noteIds).union(kbIds).union(uuids(transcripts));

  const attachments = live(all.attachments)
    .filter(
      (a) =>
        within(noteIds, a.note) || within(entryIds, a.entry) || within(topicIds, a.topic) || within(wholeEpics, a.epic),
    )
    .map((a) => ({ ...a, moved_from_note: kept(noteIds, a.moved_from_note) }));
  const contents = new Set(attachments.map(({ blob }) => blob));

  // Whatever their state: the import needs the contacts it reads the names of, and those they were merged into.
  const named = new Set<Uuid>([
    ...[...epics, ...topics, ...notes].map(({ report_to }) => report_to),
    ...questions.map(({ asked_to }) => asked_to),
    ...transcripts.flatMap(({ participants }) => participants),
  ]);
  const mergedInto = new Map(all.contacts.map((c) => [c.uuid, c.merged_into] as const));
  // A set also gives what is added while it is walked.
  for (const uuid of named) if (uuid !== null) named.add(mergedInto.get(uuid) ?? null);

  return {
    ...all,
    // Its links are more than what was ticked, and would replace those the colleague has.
    projects: all.projects.map((p) => ({ ...p, active_folder: null, web_links: null })),
    ...{ epics, topics, entries, questions, notes, attachments },
    transcripts: transcripts.map((t) => ({ ...t, outputs: t.outputs.filter(({ uuid }) => carried.has(uuid)) })),
    // A folder and a branch are of this computer.
    folders: [],
    knowledge: knowledge.map((k) => ({
      ...k,
      created_topic: kept(topicIds, k.created_topic),
      superseded_by: kept(kbIds, k.superseded_by),
      context_folder: null,
      context_branch: null,
      revisions: k.revisions.map((r) => ({ ...r, branch: null })),
      links: k.links.filter(
        (l) => l.kind !== "file" && l.folder === null && (l.target_uuid === null || carried.has(l.target_uuid)),
      ),
    })),
    kb_pairs: all.kb_pairs.filter(({ a, b }) => kbIds.has(a) && kbIds.has(b)),
    contacts: all.contacts.filter(({ uuid }) => named.has(uuid)).map((c) => ({ ...c, epic: kept(epicIds, c.epic) })),
    blobs: all.blobs.filter(({ hash }) => contents.has(hash)),
    vault: null,
    profile: null,
  };
}
