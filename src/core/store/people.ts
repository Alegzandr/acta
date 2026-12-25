/**
 * Contacts, Report to and the profile (docs/design/data.md, requests 19, 22
 * and 23). A person is always a contact, which lives at one level (all
 * projects, a project, an epic) and is seen there and below. Every write of a
 * reference checks that the record sees the contact, in the same transaction.
 * Moving a record widens ("lifts") a contact its new place would not see; a
 * contact goes down only while every use stays in sight.
 */

import { ADDRESS_MAX, DETAIL_MAX, NAME_MAX } from "../../shared/limits.ts";
import { isEmail } from "../../shared/message.ts";
import { ActaError, invalid, notFound } from "../error.ts";
import {
  ALL_PROJECTS,
  type Author,
  type Contact,
  type ContactLevel,
  type ContactSummary,
  type ContactUse,
  type EpicSummary,
  isVisible,
  joinLevels,
  type Lift,
  levelName,
  type Note,
  type Place,
  type Profile,
  type RecordKind,
  type RecordRef,
  refId,
  sameLevel,
  shortId,
  type TopicSummary,
} from "../model.ts";
import { collapse, length, personKey } from "../text.ts";
import { newUuid } from "../time.ts";
import { note, notesOf } from "./notes.ts";
import { type OwnerRow, ownerOf, placeOfOwner } from "./owners.ts";
import { question } from "./questions.ts";
import { epic, epicOf, epics, project, TREE_ORDER, topic, topicSummaries } from "./records.ts";
import { STAMP_COLS } from "./rows.ts";
import type { Store } from "./store.ts";
import { systemEvent } from "./timeline.ts";

export { ADDRESS_MAX, DETAIL_MAX, NAME_MAX };

const COLS = `id, project_id AS projectId, epic_id AS epicId, name, job_title AS jobTitle, company, email,
  address_note AS addressNote, created_by AS createdBy, merged_into AS mergedInto, ${STAMP_COLS}`;

type ContactRow = Omit<Contact, "level"> & ContactLevel;

const contactOf = ({ projectId, epicId, ...rest }: ContactRow): Contact => ({ ...rest, level: { projectId, epicId } });

function limited(what: string, text: string, max: number): string {
  const n = length(text);
  if (n > max) throw invalid(`${what} is ${n} chars; the limit is ${max}. Shorten it.`);
  return text;
}

const cleanName = (name: string) => limited("a person", collapse(name), NAME_MAX);

export function contactName(name: string): string {
  const text = cleanName(name);
  if (!text) throw invalid("a contact needs a name");
  return text;
}

/** Empty is none. */
const detail = (what: string, text: string | null, max: number) => limited(what, (text ?? "").trim(), max) || null;

/** As typed, or null for none. */
function emailOf(text: string | null): string | null {
  const email = (text ?? "").trim();
  if (email && !isEmail(email)) throw invalid("an e-mail address looks like name@example.com");
  return email || null;
}

// ---- reading ----

/** A contact, also when it is in the trash: records still name it. */
export function contactAny(store: Store, id: number): Contact {
  const row = store.get<ContactRow>(`SELECT ${COLS} FROM contacts WHERE id = ?`, id);
  if (!row) throw notFound(shortId("contact", id));
  return contactOf(row);
}

export function contact(store: Store, id: number): Contact {
  const found = contactAny(store, id);
  if (found.deletedAt !== null) throw notFound(shortId("contact", id));
  return found;
}

/** Where a live record sits, which says what contacts it sees. */
export function place(store: Store, ref: RecordRef): Place {
  switch (ref.kind) {
    case "project":
    case "epic":
    case "topic":
      return placeOfOwner(store, { level: ref.kind, id: ref.id });
    case "note":
      return { projectId: note(store, ref.id).projectId, epicId: null };
    case "question":
      return placeOfOwner(store, question(store, ref.id).owner);
    case "transcript": {
      const row = store.get<OwnerRow>(
        `SELECT project_id AS projectId, epic_id AS epicId, topic_id AS topicId
         FROM transcripts WHERE id = ? AND deleted_at IS NULL`,
        ref.id,
      );
      if (!row) throw notFound(refId(ref));
      return placeOfOwner(store, ownerOf(row));
    }
    default:
      throw invalid(`${refId(ref)} names no contact`);
  }
}

/** The same, or null when the record or what holds it is in the trash. */
function livePlace(store: Store, ref: RecordRef): Place | null {
  try {
    return place(store, ref);
  } catch (error) {
    if (error instanceof ActaError && error.code === "not_found") return null;
    throw error;
  }
}

const REPORT_TABLES = ["topics", "epics", "notes"] as const;

/** What names a contact in each table, and when that is an open item. */
const NAMINGS = [
  ["questions", "asked_contact_id", "status = 'open'"],
  ["topics", "report_contact_id", "reported_at IS NULL AND status <> 'dropped'"],
  ["epics", "report_contact_id", "reported_at IS NULL"],
  ["notes", "report_contact_id", "filed_at IS NULL"],
] as const;

/** The contacts of `rows` with their open items, in one project or everywhere, and when they were last named. */
function summaries(store: Store, rows: ContactRow[], projectId: number | null): ContactSummary[] {
  const found = new Map(rows.map((row) => [row.id, { contact: contactOf(row), open: 0, lastNamed: 0 }]));
  for (const [table, column, isOpen] of NAMINGS) {
    // One read of the table for all: its index starts with the project, so one contact alone costs as much.
    const named = store.all<{ id: number; open: number; last: number }>(
      `SELECT ${column} AS id, max(updated_at) AS last,
         count(CASE WHEN deleted_at IS NULL AND ${isOpen} AND project_id = coalesce(?, project_id) THEN 1 END) AS open
       FROM ${table} WHERE ${column} IS NOT NULL GROUP BY ${column}`,
      projectId,
    );
    for (const { id, open, last } of named) {
      const summary = found.get(id);
      if (!summary) continue;
      summary.open += open;
      summary.lastNamed = Math.max(summary.lastNamed, last);
    }
  }
  return [...found.values()];
}

/** The nearer the level, the wider the number. */
export const width = ({ projectId, epicId }: ContactLevel) => (epicId !== null ? 0 : projectId !== null ? 1 : 2);

/** The live contacts seen from `place`: nearest level first, then most open items in its project, then last named. */
export function contactsVisible(store: Store, { projectId, epicId }: Place): ContactSummary[] {
  const rows = store.all<ContactRow>(
    `SELECT ${COLS} FROM contacts
     WHERE deleted_at IS NULL AND (project_id IS NULL OR (project_id = ? AND (epic_id IS NULL OR epic_id IS ?)))`,
    projectId,
    epicId,
  );
  return summaries(store, rows, projectId).sort(
    (a, b) =>
      width(a.contact.level) - width(b.contact.level) ||
      b.open - a.open ||
      b.lastNamed - a.lastNamed ||
      (a.contact.name < b.contact.name ? -1 : Number(a.contact.name > b.contact.name)),
  );
}

/** Every live contact, with its open items wherever they are. */
export const contactsAll = (store: Store): ContactSummary[] =>
  summaries(store, store.all<ContactRow>(`SELECT ${COLS} FROM contacts WHERE deleted_at IS NULL ORDER BY id`), null);

export const contactCount = (store: Store) =>
  store.value<number>("SELECT count(*) FROM contacts WHERE deleted_at IS NULL") ?? 0;

/** Names by UUID, in the trash too: the timeline stores UUIDs and shows the name of now. */
export function contactNames(store: Store, uuids: string[]): Record<string, string> {
  const names = uuids.map((uuid) => [uuid, store.value<string>("SELECT name FROM contacts WHERE uuid = ?", uuid)]);
  return Object.fromEntries(names.filter(([, name]) => name !== undefined));
}

type Field = ContactUse["field"];
interface NamedRow {
  kind: RecordKind;
  id: number;
  field: Field;
  title: string;
  contactId: number;
}

/** Every reference to a contact from a live record. */
const NAMED = `
  SELECT 'question' AS kind, id, 'asked' AS field, text AS title, asked_contact_id AS contactId, topic_id AS topicId
    FROM questions WHERE deleted_at IS NULL AND asked_contact_id IS NOT NULL
  UNION ALL SELECT 'topic', id, 'report_to', title, report_contact_id, id
    FROM topics WHERE deleted_at IS NULL AND report_contact_id IS NOT NULL
  UNION ALL SELECT 'epic', id, 'report_to', title, report_contact_id, NULL
    FROM epics WHERE deleted_at IS NULL AND report_contact_id IS NOT NULL
  UNION ALL SELECT 'note', id, 'report_to', text, report_contact_id, NULL
    FROM notes WHERE deleted_at IS NULL AND report_contact_id IS NOT NULL
  UNION ALL SELECT 'transcript', x.id, 'participant', x.title, p.contact_id, x.topic_id
    FROM transcript_people p JOIN transcripts x ON x.id = p.transcript_id WHERE x.deleted_at IS NULL`;

/** Where a contact is named, by live records only. */
export function contactUses(store: Store, id: number): ContactUse[] {
  return store.all<NamedRow>(`SELECT * FROM (${NAMED}) WHERE contactId = ?`, id).flatMap((row) => {
    const record = { kind: row.kind, id: row.id };
    const at = livePlace(store, record);
    return at ? [{ record, place: at, title: row.title, field: row.field }] : [];
  });
}

// ---- writing ----

/** The level as it is stored, its project and epic live. */
export function checkLevel(store: Store, { projectId, epicId }: ContactLevel): ContactLevel {
  if (projectId === null) {
    if (epicId !== null) throw invalid("the level names an epic without its project");
    return ALL_PROJECTS;
  }
  if (epicId === null) project(store, projectId);
  else epicOf(store, epicId, projectId);
  return { projectId, epicId };
}

/** The details are the human's, written in the app. */
export function createContact(store: Store, input: { name: string; level: ContactLevel }, author: Author): number {
  const name = contactName(input.name);
  return store.write(() => {
    const { projectId, epicId } = checkLevel(store, input.level);
    const now = Date.now();
    return store.run(
      `INSERT INTO contacts (uuid, project_id, epic_id, name, name_key, created_by, created_at, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      newUuid(now),
      projectId,
      epicId,
      name,
      personKey(name),
      author,
      now,
      now,
      author,
    ).id;
  });
}

/** A person as a picker gives them: one there is, one to create under this name, or no one. */
export type Picked = number | { name: string } | null;

/** The id of a picked person. A new one is of the record's project. */
export function pickContact(store: Store, picked: Picked, projectId: number, author: Author): number | null {
  if (picked === null || typeof picked === "number") return picked;
  return createContact(store, { name: picked.name, level: { projectId, epicId: null } }, author);
}

export interface ContactPatch {
  name?: string;
  jobTitle?: string | null;
  company?: string | null;
  email?: string | null;
  addressNote?: string | null;
}

export function updateContact(store: Store, id: number, patch: ContactPatch, author: Author): void {
  store.write(() => {
    const cur = contact(store, id);
    const name = patch.name === undefined ? cur.name : contactName(patch.name);
    // A detail that is not edited stays, even one an import brought over the limit.
    const { jobTitle, company, email, addressNote } = patch;
    store.run(
      `UPDATE contacts SET name = ?, name_key = ?, job_title = ?, company = ?, email = ?, address_note = ?,
              updated_at = ?, updated_by = ? WHERE id = ?`,
      name,
      personKey(name),
      jobTitle === undefined ? cur.jobTitle : detail("a job title", jobTitle, DETAIL_MAX),
      company === undefined ? cur.company : detail("a company", company, DETAIL_MAX),
      email === undefined ? cur.email : emailOf(email),
      addressNote === undefined ? cur.addressNote : detail("an address note", addressNote, ADDRESS_MAX),
      Date.now(),
      author,
      id,
    );
  });
}

function writeLevel(store: Store, id: number, { projectId, epicId }: ContactLevel, author: Author, now: number): void {
  store.run(
    "UPDATE contacts SET project_id = ?, epic_id = ?, updated_at = ?, updated_by = ? WHERE id = ?",
    projectId,
    epicId,
    now,
    author,
    id,
  );
}

/** Up is never refused; down is while a record naming the contact would not see it. */
export function moveContact(store: Store, input: { id: number; level: ContactLevel }, author: Author): void {
  store.write(() => {
    const { id } = input;
    const level = checkLevel(store, input.level);
    if (sameLevel(contact(store, id).level, level)) return;
    const outside = contactUses(store, id).filter((use) => !isVisible(level, use.place));
    if (outside.length > 0) {
      const named = outside.slice(0, 3).map((use) => `${refId(use.record)} (${use.field})`);
      const more = outside.length > 3 ? ` +${outside.length - 3}` : "";
      throw new ActaError(
        "contact_in_use",
        `${shortId("contact", id)} is named outside ${levelName(level)}: ${named.join(", ")}${more}; change those first`,
        { contact: shortId("contact", id), level: levelName(level), uses: outside.length },
      );
    }
    writeLevel(store, id, level, author, Date.now());
  });
}

// ---- references: the other modules call these inside their own `write` ----

/** The contact is live and seen from `at`, else `out_of_scope`. `record` names who asks. */
export function checkRef(store: Store, contactId: number, at: Place, record: string): void {
  const { level } = contact(store, contactId);
  if (isVisible(level, at)) return;
  const name = shortId("contact", contactId);
  throw new ActaError("out_of_scope", `${name} is not visible from ${record} (it belongs to ${levelName(level)})`, {
    contact: name,
    record,
    level: levelName(level),
  });
}

/** Widens each contact named by a record that no longer sees it, just enough. */
function liftNamed(store: Store, named: NamedRow[], author: Author, now: number): Lift[] {
  return named.flatMap(({ kind, id, contactId }) => {
    const record = { kind, id };
    const at = livePlace(store, record);
    const from = contactAny(store, contactId).level;
    if (!at || isVisible(from, at)) return [];
    const to = joinLevels(from, at);
    writeLevel(store, contactId, to, author, now);
    return [{ contactId, from, to, record }];
  });
}

/** After a topic (with its questions and transcripts) or a question moved. */
export const liftFor = (store: Store, ref: RecordRef & { kind: "topic" | "question" }, author: Author, now: number) =>
  liftNamed(
    store,
    store.all<NamedRow>(
      `SELECT * FROM (${NAMED}) WHERE ${ref.kind === "topic" ? "topicId = ?" : "kind = 'question' AND id = ?"}`,
      ref.id,
    ),
    author,
    now,
  );

/** The same for every live record, after a restore or an import. */
export const liftOutOfScope = (store: Store, author: Author, now: number): Lift[] =>
  liftNamed(store, store.all<NamedRow>(NAMED), author, now);

// ---- merging ----

/** What a merge rewrote beyond the references, for its undo. */
export interface MergeTrace {
  /** System events that named the merged contact, as their new value or their old one. */
  events: { entryId: number; column: "old" | "new" }[];
  /** The pairs "Keep both" had set apart. */
  distinct: { a: number; b: number }[];
  /** Transcripts that named both contacts. */
  bothParticipants: number[];
  /** Every record that named the merged contact, those in the trash too. A trace of before had none. */
  rows?: RecordRef[];
}

/** The records with a column that names a contact. */
const NAMING = {
  question: ["questions", "asked_contact_id"],
  topic: ["topics", "report_contact_id"],
  epic: ["epics", "report_contact_id"],
  note: ["notes", "report_contact_id"],
} as const satisfies Partial<Record<RecordKind, readonly [table: string, column: string]>>;

const EVENT_COLUMNS = { old: "old_value", new: "new_value" } as const;

/**
 * Transcripts naming `from` name `into`; one that names both keeps the
 * earlier place. Returns those that named both.
 */
export function repointParticipants(store: Store, from: number, into: number): number[] {
  const both = store
    .all<{ id: number }>(
      `SELECT a.transcript_id AS id FROM transcript_people a JOIN transcript_people b
         ON b.transcript_id = a.transcript_id AND b.contact_id = ? WHERE a.contact_id = ?`,
      into,
      from,
    )
    .map((row) => row.id);
  for (const id of both) {
    store.run(
      `UPDATE transcript_people SET position = (SELECT min(position) FROM transcript_people
         WHERE transcript_id = ? AND contact_id IN (?, ?)) WHERE transcript_id = ? AND contact_id = ?`,
      id,
      from,
      into,
      id,
      into,
    );
    store.run("DELETE FROM transcript_people WHERE transcript_id = ? AND contact_id = ?", id, from);
  }
  store.run("UPDATE transcript_people SET contact_id = ? WHERE contact_id = ?", into, from);
  return both;
}

/**
 * `from` goes to the trash and what names it names `into`, which takes the
 * details it lacks, both address notes and the wider level.
 */
export function mergeContacts(
  store: Store,
  { from, into }: { from: number; into: number },
  author: Author,
): MergeTrace {
  if (from === into) throw invalid("a contact cannot be merged into itself");
  return store.write(() => {
    const a = contact(store, from);
    const b = contact(store, into);
    const now = Date.now();
    writeLevel(store, into, joinLevels(a.level, b.level), author, now);
    store.run(
      "UPDATE contacts SET job_title = ?, company = ?, email = ?, address_note = ? WHERE id = ?",
      b.jobTitle ?? a.jobTitle,
      b.company ?? a.company,
      b.email ?? a.email,
      [b.addressNote, a.addressNote].filter((text) => text !== null).join("\n\n") || null,
      into,
    );
    // Every rewritten record is stamped: an export carries the merge to another machine.
    const rows: RecordRef[] = [];
    for (const [kind, [table, column]] of Object.entries(NAMING)) {
      const named = store.all<{ id: number }>(
        `UPDATE ${table} SET ${column} = ?, updated_at = ?, updated_by = ? WHERE ${column} = ? RETURNING id`,
        into,
        now,
        author,
        from,
      );
      rows.push(...named.map(({ id }) => ({ kind: kind as keyof typeof NAMING, id })));
    }
    const attended = store.all<{ id: number }>(
      `UPDATE transcripts SET updated_at = ?, updated_by = ?
       WHERE id IN (SELECT transcript_id FROM transcript_people WHERE contact_id = ?) RETURNING id`,
      now,
      author,
      from,
    );
    rows.push(...attended.map(({ id }) => ({ kind: "transcript" as const, id })));
    const bothParticipants = repointParticipants(store, from, into);
    const trace: MergeTrace = { events: [], distinct: [], bothParticipants, rows };
    for (const column of ["old", "new"] as const) {
      const events = store.all<{ id: number }>(
        `SELECT id FROM entries WHERE kind = 'system' AND event IN ('report', 'reported')
           AND ${EVENT_COLUMNS[column]} = ?`,
        a.uuid,
      );
      for (const { id } of events) {
        rewriteEvent(store, id, column, a.uuid, b.uuid, author, now);
        trace.events.push({ entryId: id, column });
      }
    }
    trace.distinct = store.all("SELECT a, b FROM contact_distinct WHERE a = ? OR b = ?", from, from);
    store.run("DELETE FROM contact_distinct WHERE a = ? OR b = ?", from, from);
    store.run(
      "UPDATE contacts SET merged_into = ?, deleted_at = ?, deleted_by = ?, deleted_batch = ? WHERE id = ?",
      into,
      now,
      author,
      newUuid(now),
      from,
    );
    return trace;
  });
}

function rewriteEvent(
  store: Store,
  id: number,
  name: "old" | "new",
  from: string,
  to: string,
  author: Author,
  now: number,
): void {
  const column = EVENT_COLUMNS[name];
  store.run(
    `UPDATE entries SET ${column} = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ${column} = ?`,
    to,
    now,
    author,
    id,
    from,
  );
}

export interface Unmerge {
  from: number;
  /** The other contact as it was. */
  before: Contact;
  /** What named `from` before the merge, for a trace without its `rows`. */
  uses: RecordRef[];
  trace: MergeTrace;
}

/** The undo of a merge. What names someone else since, or was deleted for good, is left alone. */
export function unmergeContacts(store: Store, { from, before, uses, trace }: Unmerge, author: Author): void {
  store.write(() => {
    const now = Date.now();
    const into = before.id;
    const back = contactAny(store, from);
    if (back.mergedInto !== into)
      throw invalid(`${shortId("contact", from)} is not merged into ${shortId("contact", into)}`);
    // A level may be in the trash by now, with the import that made it: a live contact there would be out of reach.
    checkLevel(store, back.level);
    checkLevel(store, before.level);
    store.run(
      `UPDATE contacts SET merged_into = NULL, deleted_at = NULL, deleted_by = NULL, deleted_batch = NULL,
              updated_at = ?, updated_by = ? WHERE id = ?`,
      now,
      author,
      from,
    );
    writeLevel(store, into, before.level, author, now);
    store.run(
      "UPDATE contacts SET job_title = ?, company = ?, email = ?, address_note = ? WHERE id = ?",
      before.jobTitle,
      before.company,
      before.email,
      before.addressNote,
      into,
    );
    for (const { kind, id } of trace.rows ?? uses) {
      if (Object.hasOwn(NAMING, kind)) {
        const [table, column] = NAMING[kind as keyof typeof NAMING];
        store.run(
          `UPDATE ${table} SET ${column} = ?, updated_at = ?, updated_by = ? WHERE id = ? AND ${column} = ?`,
          from,
          now,
          author,
          id,
          into,
        );
      } else if (kind === "transcript" && trace.bothParticipants.includes(id)) {
        store.run(
          `INSERT OR IGNORE INTO transcript_people (transcript_id, contact_id, position)
           SELECT x.id, ?, (SELECT coalesce(max(position), 0) + 1 FROM transcript_people WHERE transcript_id = x.id)
           FROM transcripts x WHERE x.id = ?`,
          from,
          id,
        );
      } else if (kind === "transcript") {
        store.run(
          "UPDATE transcript_people SET contact_id = ? WHERE transcript_id = ? AND contact_id = ?",
          from,
          id,
          into,
        );
      }
      if (kind === "transcript") {
        store.run("UPDATE transcripts SET updated_at = ?, updated_by = ? WHERE id = ?", now, author, id);
      }
    }
    const other = contactAny(store, into);
    for (const { entryId, column } of trace.events) {
      rewriteEvent(store, entryId, column === "new" ? "new" : "old", other.uuid, back.uuid, author, now);
    }
    for (const { a, b } of trace.distinct) keepApart(store, a, b);
  });
}

/** The end of a contact's `merged_into` chain, which a file may have made a loop. */
export function followMerges(store: Store, id: number): number {
  let current = id;
  for (let i = 0; i < 32; i++) {
    const next = store.value<number | null>("SELECT merged_into FROM contacts WHERE id = ?", current);
    if (next == null || next === current) break;
    current = next;
  }
  return current;
}

/** After an import brought merges made elsewhere: what names a merged contact names the one that holds it. */
export function repointMerged(store: Store): void {
  for (const { id } of store.all<{ id: number }>("SELECT id FROM contacts WHERE merged_into IS NOT NULL")) {
    const into = followMerges(store, id);
    if (into === id) continue;
    store.run("UPDATE questions SET asked_contact_id = ? WHERE asked_contact_id = ?", into, id);
    for (const table of REPORT_TABLES) {
      store.run(`UPDATE ${table} SET report_contact_id = ? WHERE report_contact_id = ?`, into, id);
    }
    repointParticipants(store, id, into);
  }
}

const pair = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)] as const;

function keepApart(store: Store, a: number, b: number): void {
  store.run(
    `INSERT OR IGNORE INTO contact_distinct (a, b)
     SELECT x.id, y.id FROM contacts x, contacts y WHERE x.id = ? AND y.id = ? AND x.id <> y.id`,
    ...pair(a, b),
  );
}

/** "Keep both": the pair is no longer shown as a possible duplicate. */
export const markDistinct = (store: Store, { a, b }: { a: number; b: number }) =>
  store.write(() => keepApart(store, a, b));

/** The undo of `markDistinct`. */
export const clearDistinct = (store: Store, { a, b }: { a: number; b: number }) =>
  store.write(() => {
    store.run("DELETE FROM contact_distinct WHERE a = ? AND b = ?", ...pair(a, b));
  });

export const isDistinct = (store: Store, { a, b }: { a: number; b: number }) =>
  store.value("SELECT 1 FROM contact_distinct WHERE a = ? AND b = ?", ...pair(a, b)) !== undefined;

/** The contacts kept apart from this one. */
export const distinctFrom = (store: Store, id: number): number[] =>
  store
    .all<{ id: number }>(
      "SELECT b AS id FROM contact_distinct WHERE a = ? UNION SELECT a FROM contact_distinct WHERE b = ?",
      id,
      id,
    )
    .map((row) => row.id);

/** All that says a contact: two merged again after an undo must be tied as they were, or the next undo would forget. */
export interface ContactTies {
  uses: Pick<ContactUse, "record" | "field">[];
  distinct: number[];
  /** The timeline events that name them, by id. */
  events: number[];
}

export function contactTies(store: Store, id: number): ContactTies {
  const { uuid } = contactAny(store, id);
  const events = store.all<{ id: number }>(
    `SELECT id FROM entries WHERE kind = 'system' AND event IN ('report', 'reported')
       AND (old_value = ? OR new_value = ?) ORDER BY id`,
    uuid,
    uuid,
  );
  return {
    uses: contactUses(store, id).map(({ record, field }) => ({ record, field })),
    distinct: distinctFrom(store, id),
    events: events.map((event) => event.id),
  };
}

// ---- Report to (request 19) ----

/** The table of a record that may have a Report to, and its contact now. */
function reporting(store: Store, ref: RecordRef): { table: string; contactId: number | null } {
  switch (ref.kind) {
    case "topic":
      return { table: "topics", contactId: topic(store, ref.id).report.to?.id ?? null };
    case "epic":
      return { table: "epics", contactId: epic(store, ref.id).report.to?.id ?? null };
    case "note":
      return { table: "notes", contactId: note(store, ref.id).reportTo?.id ?? null };
    case "project":
      throw invalid("projects have no report_to");
    default:
      throw invalid(`${refId(ref)} has no report_to`);
  }
}

/** Another contact is not reported to yet. On a topic, the timeline keeps both, by UUID. */
export function setReportTo(
  store: Store,
  { record, contactId }: { record: RecordRef; contactId: number | null },
  author: Author,
): void {
  store.write(() => {
    const current = reporting(store, record);
    if (current.contactId === contactId) return;
    if (contactId !== null) checkRef(store, contactId, place(store, record), refId(record));
    const now = Date.now();
    const reset = record.kind === "note" ? "" : ", reported_at = NULL, reported_by = NULL";
    store.run(
      `UPDATE ${current.table} SET report_contact_id = ?, updated_at = ?, updated_by = ?${reset} WHERE id = ?`,
      contactId,
      now,
      author,
      record.id,
    );
    if (record.kind !== "topic") return;
    const uuid = (id: number | null) => (id === null ? null : contactAny(store, id).uuid);
    const change = { kind: "report", old: uuid(current.contactId), new: uuid(contactId) } as const;
    systemEvent(store, record.id, change, author, now);
  });
}

/** Marks a topic or an epic reported to its contact, or not. */
/** The same with a person as a picker gives them. */
export function reportToPicked(
  store: Store,
  { record, to }: { record: RecordRef; to: Picked },
  author: Author,
): number | null {
  return store.write(() => {
    const contactId = pickContact(store, to, place(store, record).projectId, author);
    setReportTo(store, { record, contactId }, author);
    return contactId;
  });
}

export function setReported(
  store: Store,
  { record, reported }: { record: RecordRef; reported: boolean },
  author: Author,
): void {
  store.write(() => {
    if (record.kind === "note") throw invalid(`${refId(record)} has no reported`);
    const { table, contactId } = reporting(store, record);
    if (contactId === null) throw invalid(`${refId(record)} has no report_to; set one first`);
    const { report } = record.kind === "epic" ? epic(store, record.id) : topic(store, record.id);
    if ((report.at !== null) === reported) return;
    const now = Date.now();
    store.run(
      `UPDATE ${table} SET reported_at = ?, reported_by = ?, updated_at = ?, updated_by = ? WHERE id = ?`,
      reported ? now : null,
      reported ? author : null,
      now,
      author,
      record.id,
    );
    if (record.kind !== "topic") return;
    const { uuid } = contactAny(store, contactId);
    const change = { kind: "reported", old: reported ? null : uuid, new: reported ? uuid : null } as const;
    systemEvent(store, record.id, change, author, now);
  });
}

/** A topic or an epic without a contact takes that of the first note filed into it that has one. */
export function carryPerson(store: Store, notes: readonly number[], target: RecordRef, author: Author): void {
  if (reporting(store, target).contactId !== null) return;
  const contactId = notes.map((id) => note(store, id).reportTo?.id).find((id) => id !== undefined);
  if (contactId !== undefined) setReportTo(store, { record: target, contactId }, author);
}

/** What is still to be reported to a contact in a project. */
export interface ReportTargets {
  topics: TopicSummary[];
  epics: EpicSummary[];
  notes: Note[];
}

export function reportTargets(
  store: Store,
  { projectId, contactId }: { projectId: number; contactId: number },
): ReportTargets {
  return {
    topics: topicSummaries(
      store,
      `WHERE t.project_id = ? AND t.deleted_at IS NULL AND t.report_contact_id = ?
         AND t.reported_at IS NULL AND t.status <> 'dropped' ORDER BY ${TREE_ORDER}`,
      projectId,
      contactId,
    ),
    epics: epics(store, projectId).filter((e) => !e.reported && e.reportTo?.id === contactId),
    notes: notesOf(
      store,
      `WHERE project_id = ? AND deleted_at IS NULL AND filed_at IS NULL AND report_contact_id = ?
       ORDER BY created_at DESC, id DESC`,
      projectId,
      contactId,
    ),
  };
}

// ---- profile (request 23) ----

export const profile = (store: Store): Profile =>
  store.get<Profile>("SELECT name, job_title AS jobTitle FROM profile WHERE id = 1") ?? { name: null, jobTitle: null };

/** Empty text clears a field. */
export function setProfile(store: Store, input: Profile): void {
  const name = cleanName(input.name ?? "") || null;
  const jobTitle = detail("a job title", input.jobTitle, DETAIL_MAX);
  store.write(() =>
    store.run(
      `INSERT INTO profile (id, name, job_title, updated_at) VALUES (1, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, job_title = excluded.job_title, updated_at = excluded.updated_at`,
      name,
      jobTitle,
      Date.now(),
    ),
  );
}
