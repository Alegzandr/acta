/**
 * Meeting transcripts on a project, an epic or a topic (ADR 0016). Only the user adds,
 * edits and deletes them; Claude Code reads them and marks them processed with
 * what came out. The text never changes once added.
 */
import { type IsoDate, parseIsoDate } from "../date.ts";
import { invalid, notFound } from "../error.ts";
import {
  type Author,
  type ContactRef,
  clampPage,
  isAgent,
  type Owner,
  type Page,
  type PageRequest,
  type RecordKind,
  type RecordRef,
  refId,
  shortId,
  type Transcript,
  type TranscriptOutput,
} from "../model.ts";
import { collapse, length } from "../text.ts";
import { newUuid } from "../time.ts";
import { MAX_CHARS, MAX_LINES } from "../transcript.ts";
import { oneLine } from "../transcript-lines.ts";
import { type OwnerRow, ownedBy, ownerIds, ownerOf, placeOfOwner, touch } from "./owners.ts";
import { checkRef, followMerges, type Picked, pickContact } from "./people.ts";
import { STAMP_COLS } from "./rows.ts";
import type { SqlValue, Store } from "./store.ts";

const TITLE_MAX = 120;
const SOURCE_MAX = 200;
const PEOPLE_MAX = 30;
const OUTPUTS_MAX = 100;

export interface NewTranscript {
  owner: Owner;
  title: string;
  metOn?: string | null;
  participants?: readonly number[];
  /** The name of the imported file, empty when pasted. */
  source?: string;
  /** As `transcript.ts` gives it. */
  text: string;
}

export interface TranscriptPatch {
  title?: string;
  metOn?: string | null;
  participants?: readonly number[];
}

/** What came out of a transcript is one of these, by the name the file format gives them too. */
const OUTPUT_TABLES: Partial<Record<RecordKind, string>> = {
  ...{ topic: "topics", epic: "epics", entry: "entries", question: "questions", contact: "contacts", kb: "kb_entries" },
};

// ---- reading ----

type Row = Omit<Transcript, "owner" | "participants" | "outputs"> & OwnerRow & { outputs: string };

/** The live transcripts, in no topic or epic of the trash, that a condition selects. */
const select = (store: Store, where: string, ...params: SqlValue[]): Transcript[] =>
  store
    .all<Row>(
      `SELECT id, project_id AS projectId, epic_id AS epicId, topic_id AS topicId, title, met_on AS metOn, source,
              lines, chars, processed_at AS processedAt, processed_by AS processedBy, outputs, created_by AS createdBy,
              ${STAMP_COLS} FROM transcripts x WHERE ${LIVE} AND ${where}`,
      ...params,
    )
    .map(({ epicId, topicId, outputs, ...row }) => ({
      ...row,
      owner: ownerOf({ projectId: row.projectId, epicId, topicId }),
      outputs: outputsOf(store, outputs),
      participants: participants(store, row.id),
    }));

const LIVE = `x.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM topics t WHERE t.id = x.topic_id AND t.deleted_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM epics e WHERE e.id = x.epic_id AND e.deleted_at IS NOT NULL)`;
/** The newest meeting first, those without a day last. */
const ORDER = "met_on IS NULL, met_on DESC, created_at DESC, id DESC";

/** What someone working at `owner` sees: an epic's own and its topics', a project's all. Its parameters are ids. */
const under = ({ level, id }: Owner): [string, ...number[]] =>
  level === "epic"
    ? ["(epic_id = ? OR topic_id IN (SELECT id FROM topics WHERE epic_id = ? AND deleted_at IS NULL))", id, id]
    : [level === "topic" ? "topic_id = ?" : "project_id = ?", id];

const participants = (store: Store, id: number): ContactRef[] =>
  store
    .all<{ id: number; name: string; trashed: number }>(
      `SELECT c.id, c.name, c.deleted_at IS NOT NULL AS trashed FROM transcript_people p
       JOIN contacts c ON c.id = p.contact_id WHERE p.transcript_id = ? ORDER BY p.position, c.id`,
      id,
    )
    .map(({ trashed, ...contact }) => ({ ...contact, inTrash: trashed === 1 }));

/** A list a newer Acta wrote in another shape reads as empty. */
function outputsOf(store: Store, json: string): TranscriptOutput[] {
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    list = [];
  }
  const known = (o: TranscriptOutput) => typeof o?.kind === "string" && typeof o.uuid === "string";
  return (Array.isArray(list) ? list.filter(known) : []).map(({ kind, uuid }: TranscriptOutput) => {
    const table = Object.hasOwn(OUTPUT_TABLES, kind) ? OUTPUT_TABLES[kind as RecordKind] : undefined;
    const id = table && store.value<number>(`SELECT id FROM ${table} WHERE uuid = ?`, uuid);
    return { kind, uuid, record: id ? { kind: kind as RecordKind, id } : null };
  });
}

export function transcript(store: Store, id: number): Transcript {
  const [found] = select(store, "id = ?", id);
  if (!found) throw notFound(shortId("transcript", id));
  return found;
}

export function transcriptText(store: Store, id: number): string {
  const text = store.value<string>(`SELECT text FROM transcripts x WHERE ${LIVE} AND id = ?`, id);
  if (text === undefined) throw notFound(shortId("transcript", id));
  return text;
}

/** The transcripts on this very project, epic or topic. */
export const transcripts = (store: Store, { level, id }: Owner): Transcript[] =>
  select(store, `${ownedBy(level)} ORDER BY ${ORDER}`, id);

/** What a list shows of one. */
export interface TranscriptRow extends Pick<Transcript, "id" | "owner" | "title" | "metOn"> {
  processed: boolean;
}

/** The owner's own first, then those of what it holds. */
export function transcriptsUnder(store: Store, owner: Owner, page?: PageRequest): Page<TranscriptRow> {
  const [where, ...ids] = under(owner);
  const { offset, limit } = clampPage(page);
  const from = `FROM transcripts x WHERE ${LIVE} AND ${where}`;
  const items = store
    .all<OwnerRow & Omit<TranscriptRow, "owner" | "processed"> & { processed: number }>(
      `SELECT id, project_id AS projectId, epic_id AS epicId, topic_id AS topicId, title, met_on AS metOn,
              processed_at IS NOT NULL AS processed
       ${from} ORDER BY (${ownedBy(owner.level)}) IS NOT TRUE, ${ORDER} LIMIT ? OFFSET ?`,
      ...[...ids, owner.id, limit, offset],
    )
    .map(({ projectId, epicId, topicId, processed, ...row }) => ({
      ...row,
      owner: ownerOf({ projectId, epicId, topicId }),
      processed: processed === 1,
    }));
  return { items, total: store.value<number>(`SELECT count(*) ${from}`, ...ids) ?? 0, offset };
}

/** Those a contact took part in. */
export const transcriptsWith = (store: Store, contactId: number): Transcript[] =>
  select(
    store,
    `id IN (SELECT transcript_id FROM transcript_people WHERE contact_id = ?) ORDER BY ${ORDER}`,
    contactId,
  );

/** The agent's list: those to process first, with how many there are of both. */
export function transcriptsPage(store: Store, owner: Owner, limit: number) {
  const [where, ...ids] = under(owner);
  const counts = store.get<{ total: number; open: number }>(
    `SELECT count(*) AS total, count(*) FILTER (WHERE processed_at IS NULL) AS open
     FROM transcripts x WHERE ${LIVE} AND ${where}`,
    ...ids,
  ) as { total: number; open: number };
  const items = select(store, `${where} ORDER BY processed_at IS NOT NULL, ${ORDER} LIMIT ?`, ...ids, limit);
  return { items, ...counts };
}

/** Those waiting to be processed under `owner`, the oldest first. */
export function unprocessedTranscripts(store: Store, owner: Owner): { id: number; owner: Owner; title: string }[] {
  const [where, ...ids] = under(owner);
  return store
    .all<OwnerRow & { id: number; title: string }>(
      `SELECT id, title, project_id AS projectId, epic_id AS epicId, topic_id AS topicId
       FROM transcripts x WHERE ${LIVE} AND ${where} AND processed_at IS NULL ORDER BY id`,
      ...ids,
    )
    .map((row) => ({ id: row.id, owner: ownerOf(row), title: row.title }));
}

// ---- writing ----

function humanOnly(author: Author, does: string): void {
  if (isAgent(author)) {
    throw invalid(`only the user ${does} a transcript; Claude Code reads it and marks it processed`);
  }
}

function titleText(title: string): string {
  const text = collapse(title);
  if (!text) throw invalid("a transcript needs a title");
  if (length(text) > TITLE_MAX) throw invalid(`a title is ${length(text)} chars; the limit is ${TITLE_MAX}`);
  return text;
}

function meetingDay(day: string | null): IsoDate | null {
  const date = day === null ? null : parseIsoDate(day);
  if (day !== null && date === null) throw invalid("a meeting date is a day as YYYY-MM-DD, in 2000 to 2099");
  return date;
}

function bodyLines(text: string): string[] {
  const lines = text.split(/\r?\n/).flatMap((line) => line.trimEnd() || []);
  if (lines.length === 0) throw invalid("a transcript must not be empty");
  if (lines.length > MAX_LINES) throw invalid(`a transcript has ${lines.length} lines; the limit is ${MAX_LINES}`);
  return lines;
}

/** Replaces the participants. One named already stays, though it went to the trash since. */
function setPeople(store: Store, id: number, owner: Owner, people: readonly number[]): void {
  if (people.length > PEOPLE_MAX) throw invalid(`a transcript names at most ${PEOPLE_MAX} participants`);
  const place = placeOfOwner(store, owner);
  const named = new Set(participants(store, id).map((contact) => contact.id));
  store.run("DELETE FROM transcript_people WHERE transcript_id = ?", id);
  for (const [position, contactId] of [...new Set(people.map((c) => followMerges(store, c)))].entries()) {
    if (!named.has(contactId)) checkRef(store, contactId, place, shortId("transcript", id));
    store.run(
      "INSERT INTO transcript_people (transcript_id, contact_id, position) VALUES (?, ?, ?)",
      id,
      contactId,
      position,
    );
  }
}

export function addTranscript(store: Store, input: NewTranscript, author: Author): number {
  humanOnly(author, "adds");
  const { owner } = input;
  const title = titleText(input.title);
  const metOn = meetingDay(input.metOn ?? null);
  const source = [...oneLine(input.source ?? "")].slice(0, SOURCE_MAX).join("");
  const lines = bodyLines(input.text);
  const text = lines.join("\n");
  const chars = length(text);
  if (chars > MAX_CHARS) throw invalid(`a transcript has ${chars} characters; the limit is ${MAX_CHARS}`);
  return store.write(() => {
    const { projectId, epicId, topicId } = ownerIds(store, owner);
    const now = Date.now();
    const { id } = store.run(
      `INSERT INTO transcripts (uuid, project_id, epic_id, topic_id, title, met_on, source, text, lines, chars,
                                created_by, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...[newUuid(now), projectId, epicId, topicId, title, metOn, source, text, lines.length, chars],
      ...[author, now, now, author],
    );
    setPeople(store, id, owner, input.participants ?? []);
    touch(store, owner, author, now);
    return id;
  });
}

/** People as the window picks them: a contact, or the name of a new one, made in the same write. */
export type Participant = Exclude<Picked, null>;

/** `made`: the contacts it created. */
export function importTranscript(
  store: Store,
  { people, ...input }: Omit<NewTranscript, "participants"> & { people: readonly Participant[] },
  author: Author,
): { id: number; made: number[] } {
  return store.write(() => {
    const { projectId } = ownerIds(store, input.owner);
    const participants = people.map((person) => pickContact(store, person, projectId, author) as number);
    const made = participants.filter((_, i) => typeof people[i] !== "number");
    return { id: addTranscript(store, { ...input, participants }, author), made };
  });
}

/** One more who was there. False when they are named already. */
export function addParticipant(
  store: Store,
  { id, person }: { id: number; person: Participant },
  author: Author,
): { contactId: number; made: number[] } | false {
  return store.write(() => {
    const { projectId, participants } = transcript(store, id);
    const contactId = pickContact(store, person, projectId, author) as number;
    const ids = participants.map((contact) => contact.id);
    if (ids.includes(contactId)) return false;
    editTranscript(store, id, { participants: [...ids, contactId] }, author);
    return { contactId, made: typeof person === "number" ? [] : [contactId] };
  });
}

/** False when nothing changed. */
export function editTranscript(store: Store, id: number, patch: TranscriptPatch, author: Author): boolean {
  humanOnly(author, "edits");
  return store.write(() => {
    const cur = transcript(store, id);
    const title = patch.title === undefined ? cur.title : titleText(patch.title);
    const metOn = patch.metOn === undefined ? cur.metOn : meetingDay(patch.metOn);
    const people = cur.participants.map((contact) => contact.id);
    const samePeople = !patch.participants || patch.participants.join() === people.join();
    if (title === cur.title && metOn === cur.metOn && samePeople) return false;
    if (!samePeople) setPeople(store, id, cur.owner, patch.participants ?? []);
    store.run(
      "UPDATE transcripts SET title = ?, met_on = ?, updated_at = ?, updated_by = ? WHERE id = ?",
      ...[title, metOn, Date.now(), author, id],
    );
    return true;
  });
}

function setMark(
  store: Store,
  id: number,
  mark: { at: number; by: Author; outputs: readonly Pick<TranscriptOutput, "kind" | "uuid">[] },
  author: Author,
): void {
  if (mark.outputs.length > OUTPUTS_MAX) throw invalid(`a processed mark names at most ${OUTPUTS_MAX} records`);
  store.run(
    `UPDATE transcripts SET processed_at = ?, processed_by = ?, outputs = ?, updated_at = ?, updated_by = ?
     WHERE id = ?`,
    mark.at,
    mark.by,
    JSON.stringify(mark.outputs.map(({ kind, uuid }) => ({ kind, uuid }))),
    Date.now(),
    author,
    id,
  );
}

/** Marks a transcript processed, with the live records of its project that came out of it, if any. */
export function markProcessed(
  store: Store,
  { id, outputs }: { id: number; outputs: readonly RecordRef[] },
  author: Author,
): void {
  store.write(() => {
    const { projectId } = transcript(store, id);
    const found = new Map(
      outputs.map((record) => {
        const table = OUTPUT_TABLES[record.kind];
        if (!table) {
          throw invalid(`${refId(record)} cannot be an output (a topic, epic, entry, question, contact or K id can)`);
        }
        const project = record.kind === "entry" ? "(SELECT project_id FROM topics WHERE id = topic_id)" : "project_id";
        const row = store.get<{ uuid: string; projectId: number | null }>(
          `SELECT uuid, ${project} AS projectId FROM ${table} WHERE id = ? AND deleted_at IS NULL`,
          record.id,
        );
        if (!row) throw notFound(refId(record));
        // A contact of all projects has none.
        if (row.projectId !== null && row.projectId !== projectId) {
          throw invalid(`${refId(record)} is in another project than ${shortId("transcript", id)}`);
        }
        return [row.uuid, { kind: record.kind as string, uuid: row.uuid }] as const;
      }),
    );
    setMark(store, id, { at: Date.now(), by: author, outputs: [...found.values()] }, author);
  });
}

/** Takes the mark back. What came out stays known until the next mark. False when there was none. */
export function clearProcessed(store: Store, id: number, author: Author): boolean {
  return store.write(() => {
    if (transcript(store, id).processedAt === null) return false;
    store.run(
      "UPDATE transcripts SET processed_at = NULL, processed_by = NULL, updated_at = ?, updated_by = ? WHERE id = ?",
      Date.now(),
      author,
      id,
    );
    return true;
  });
}

/** The undo of `clearProcessed`: the mark as it was read before. */
export function restoreProcessed(
  store: Store,
  mark: { id: number; at: number; by: Author; outputs: readonly Pick<TranscriptOutput, "kind" | "uuid">[] },
  author: Author,
): void {
  humanOnly(author, "restores the mark of");
  store.write(() => {
    transcript(store, mark.id);
    setMark(store, mark.id, mark, author);
  });
}
