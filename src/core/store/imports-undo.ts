/**
 * The undo of an import by Claude Code (ADR 0020, section 5; data.md request
 * 29): what it would do, counted, then the same in one transaction. The
 * folder's settings file is `imports-settings.ts`'s, around this.
 *
 * It is the person's: no tool and no code under `agent/` calls it. What it
 * puts in the trash is one delete batch whose id is the import's UUID. The
 * import's own rows stay as they were written, but for the values that are not
 * its own any more, so a restore can bind the keys and link the folder again.
 */
import { isDeepStrictEqual } from "node:util";
import { samePath } from "../claude/commit-rules.ts";
import { ifThere, invalid } from "../error.ts";
import {
  AUTHORS,
  type Author,
  type Import,
  type ImportKind,
  importId,
  isAgent,
  isVisible,
  type RecordRef,
  recordOfImport,
  refId,
} from "../model.ts";
import { allFolders, refreshLinkIndex } from "./folders.ts";
import {
  closeImportNotice,
  type Facts,
  type Field,
  type FileVersion,
  fieldHash,
  fileValue,
  type ImportAction,
  importRecord,
  isField,
  isKnowledge,
  type Known,
  type KnownFields,
  liveFacts,
  liveValue,
  reportedValue,
  uuidOf,
  type Values,
  verifiedValue,
} from "./imports.ts";
import { mergedPeople, person, personNamed } from "./imports-people.ts";
import { patchRecord } from "./imports-write.ts";
import { type KbPatch, update as updateKb } from "./kb.ts";
import { endedIn, makeLive, superseded } from "./kb-states.ts";
import { contact, contactUses, place, setReported } from "./people.ts";
import { project } from "./records.ts";
import type { Store } from "./store.ts";
import { cascade, idList, isTrashed, type Rows, rank, tableOfRecord } from "./trash-rows.ts";

/** Why an import cannot be undone now. */
export type UndoBlocked =
  | { why: "undone" }
  /** Restore it first. */
  | { why: "projectInTrash"; projectId: number }
  /** The project's newest: undo it first. */
  | { why: "newer"; importId: number };

/** For a terminal, in one line. */
export function blockedReason(id: number, blocked: UndoBlocked): string {
  switch (blocked.why) {
    case "undone":
      return `${importId(id)} was already undone`;
    case "projectInTrash":
      return `restore ${refId({ kind: "project", id: blocked.projectId })} from the trash first`;
    case "newer":
      return `undo ${importId(blocked.importId)} first: it is newer than ${importId(id)}`;
  }
}

/** The link of an import, and Acta's entries in the folder's settings file. */
export interface UndoLink {
  /** Where the folder is now. */
  path: string;
  /** Its record goes to the trash; false when the person removed it before. */
  unlinked: boolean;
  /** The folder is attached elsewhere in Acta too: its settings serve that link and stay. */
  shared: boolean;
  /** Entries taken out of the settings file, and those that stay because they were changed since. */
  settings: number;
  settingsKept: number;
  /** The file cannot be read or written now: the folder keeps them. */
  unreachable: boolean;
}

/** What undoing an import does: the numbers of its confirmation. */
export interface UndoPreview {
  /** When set, it cannot be undone and nothing else here is counted. */
  blocked: UndoBlocked | null;
  /** The project the import created, which goes with everything in it. */
  project: { id: number; title: string } | null;
  /** Records that go to the trash, without the folder of `link` and Acta's own timeline events. */
  records: number;
  /** Those of them the import did not create. */
  added: number;
  /** Those it created that were changed since. */
  edited: number;
  /** Values put back, a memory made live again included. */
  values: number;
  /** Values left alone: changed since, on a record deleted or settled since, or naming a person who is gone. */
  valuesKept: number;
  /** Contacts it created that stay: something outside it names them. */
  contactsKept: number;
  link: UndoLink | null;
}

/** A row of `import_items`, as the undo and the restore read it. */
export interface UndoItem {
  kind: ImportKind;
  id: number;
  action: ImportAction;
  key: string | null;
  bound: boolean;
  /** The import that held the key before, when it was not `bound`. */
  previous: number | null;
  /**
   * The derived key that `key` stands for since this import: the record held
   * it when `previous` is set, and an undo gives it back. A restore puts it in
   * the binding's `base`.
   */
  base: string | null;
  fields: KnownFields;
}

export const recordOf = ({ kind, id }: Pick<UndoItem, "kind" | "id">) => recordOfImport(kind, id);

/** Every item of an import, its keys and hashes included. */
export const undoItems = (store: Store, id: number): UndoItem[] =>
  store
    .all<Omit<UndoItem, "bound" | "fields"> & { bound: number; fields: string }>(
      `SELECT kind, record_id AS id, action, key, bound, previous_import AS previous, base, fields
       FROM import_items WHERE import_id = ? ORDER BY kind, record_id`,
      id,
    )
    // One that cannot be read refuses the whole: a guess would trash or rewrite the wrong thing.
    .map((row) => ({ ...row, bound: row.bound !== 0, fields: JSON.parse(row.fields) }));

export const knownOf = (fields: KnownFields) =>
  (Object.entries(fields) as [string, Known][]).filter((pair): pair is [Field, Known] => isField(pair[0]));

/** What a field of a live record holds now; `old` names the file of a `file` field. */
export function valueNow(store: Store, item: UndoItem, facts: Facts, field: Field, old: string): string | null {
  switch (field) {
    case "live":
      return liveValue(store, item.id);
    case "reported":
      return reportedValue(store, item.kind, item.id);
    case "verified":
      return verifiedValue(store, item.id);
    case "file":
      return fileValue(store, item.id, JSON.parse(old) as FileVersion);
    default:
      return facts.values[field] ?? null;
  }
}

/** A value from before as it reads now: the person it names may have been merged into another since. */
export function asNow(store: Store, field: Field, old: string): string {
  if (field !== "report" && field !== "asked") return old;
  const now = personNamed(store, old);
  return now === null ? old : uuidOf(store, { kind: "contact", id: now });
}

/**
 * The fields of a record the import updated, with those whose value is not the
 * one it wrote marked so. Null when there is none to mark, or the record is
 * in the trash.
 */
export function noLongerIts(store: Store, item: UndoItem): KnownFields | null {
  const facts = item.action === "created" ? null : liveFacts(store, item.kind, item.id);
  if (!facts) return null;
  const fields = { ...item.fields };
  let any = false;
  for (const [field, known] of knownOf(fields)) {
    if (known.old === undefined || known.wrote === "") continue;
    const now = valueNow(store, item, facts, field, known.old);
    if (now === null || fieldHash(now) === known.wrote) continue;
    fields[field] = { ...known, wrote: "" };
    any = true;
  }
  return any ? fields : null;
}

export const saveFields = (store: Store, id: number, { kind, id: record }: UndoItem, fields: KnownFields) =>
  store.run(
    "UPDATE import_items SET fields = ? WHERE import_id = ? AND kind = ? AND record_id = ?",
    JSON.stringify(fields),
    id,
    kind,
    record,
  );

/** The values of one record that go back. */
interface Revert {
  kind: ImportKind;
  id: number;
  fields: Values;
}

/** The whole undo, computed and not written. */
interface Plan {
  preview: UndoPreview;
  items: UndoItem[];
  reverts: Revert[];
  /** The records whose cascades go to the trash. */
  roots: RecordRef[];
}

const holds = (rows: Rows, record: RecordRef) => rows.get(tableOfRecord(record))?.has(record.id) ?? false;

/** The live rows under `roots`: what a delete of each would take. */
function liveUnder(store: Store, roots: readonly RecordRef[]): Rows {
  const rows: Rows = new Map();
  for (const root of roots) {
    // Already under an earlier root, and all it holds with it.
    if (holds(rows, root)) continue;
    for (const { table, where, params } of cascade(root)) {
      const ids = rows.get(table) ?? new Set();
      rows.set(table, ids);
      for (const { id } of store.all<{ id: number }>(
        `SELECT id FROM ${table} WHERE (${where}) AND deleted_at IS NULL`,
        ...params,
      )) {
        ids.add(id);
      }
    }
  }
  return rows;
}

export function blockedBy(store: Store, { id, projectId, undoneAt }: Import): UndoBlocked | null {
  if (undoneAt !== null) return { why: "undone" };
  if (isTrashed(store, { kind: "project", id: projectId }) !== false) return { why: "projectInTrash", projectId };
  const newest = store.value<number>(
    "SELECT max(id) FROM imports WHERE project_id = ? AND undone_at IS NULL",
    projectId,
  ) as number;
  return newest === id ? null : { why: "newer", importId: newest };
}

export const folderRow = (store: Store, id: number) => {
  const row = store.get<{ path: string; live: number }>(
    "SELECT path, deleted_at IS NULL AS live FROM folders WHERE id = ?",
    id,
  );
  return row ? { path: row.path, live: row.live !== 0 } : null;
};

/** What the undo would do to the database. The entries in the settings file are not looked at. */
export function undoPlan(store: Store, id: number): Plan {
  const found = importRecord(store, id);
  const preview: UndoPreview = {
    ...{ blocked: blockedBy(store, found), project: null, link: null },
    ...{ records: 0, added: 0, edited: 0, values: 0, valuesKept: 0, contactsKept: 0 },
  };
  const plan: Plan = { preview, items: [], reverts: [], roots: [] };
  if (preview.blocked) return plan;
  plan.items = undoItems(store, id);

  // What it created and nobody deleted since, containers first so that what
  // they hold is read once. Contacts wait for the rest.
  const created = plan.items
    .filter((item) => item.action === "created")
    .map(recordOf)
    .filter((record) => isTrashed(store, record) === false);
  plan.roots = created.filter((r) => r.kind !== "contact").sort((a, b) => rank(a) - rank(b));
  const folder = found.folderId === null ? null : folderRow(store, found.folderId);
  const linked = found.folderId !== null && folder?.live ? { kind: "folder" as const, id: found.folderId } : null;
  if (linked) plan.roots.push(linked);
  const rows = liveUnder(store, plan.roots);

  // The values, before the contacts: one that goes back can name one.
  const again = liveAgain(store, rows);
  for (const item of plan.items) {
    if (item.action === "created") continue;
    const isAgain = isKnowledge(item.kind) && again.delete(item.id);
    const { fields, kept } = valuesBack(store, item, isAgain);
    // The verified date is part of the body it goes back with.
    const going = Object.keys(fields);
    preview.values += going.filter((field) => field !== "verified").length;
    preview.valuesKept += kept;
    if (going.length > 0) plan.reverts.push({ kind: item.kind, id: item.id, fields });
  }
  preview.values += again.size;
  for (const [entryId, kind] of again) plan.reverts.push({ kind, id: entryId, fields: { live: "live" } });

  const contacts = new Set(rows.get("contacts"));
  rows.set("contacts", contacts);
  for (const record of created.filter((r) => r.kind === "contact")) {
    if (namedByWhatStays(store, record.id, rows, plan)) preview.contactsKept++;
    else {
      plan.roots.push(record);
      contacts.add(record.id);
    }
  }

  for (const [table, ids] of rows) {
    preview.records +=
      table === "entries"
        ? (store.value<number>(
            "SELECT count(*) FROM entries WHERE kind <> 'system' AND id IN (SELECT value FROM json_each(?))",
            idList(rows, table),
          ) as number)
        : ids.size;
  }
  if (linked) preview.records--;
  let own = 0;
  for (const item of plan.items) {
    if (item.action !== "created" || !holds(rows, recordOf(item))) continue;
    own++;
    if (item.kind === "project") preview.project = { id: item.id, title: project(store, item.id).title };
    if (editedSince(store, item)) preview.edited++;
  }
  preview.added = preview.records - own;

  if (found.folderPath !== null) {
    // Where the record says, live or not: a renamed folder is followed there, and its settings with it.
    const path = folder?.path ?? found.folderPath;
    const shared = allFolders(store).some((f) => samePath(f.path, path) && !holds(rows, { kind: "folder", id: f.id }));
    preview.link = { path, unlinked: linked !== null, shared, settings: 0, settingsKept: 0, unreachable: false };
  }
  return plan;
}

/**
 * The live entries outside `rows` whose text ends in one of it, through others
 * of it or of imports undone before: it would be live nowhere.
 */
function liveAgain(store: Store, rows: Rows): Map<number, "memory" | "document"> {
  const going = rows.get("kb_entries");
  if (!going?.size) return new Map();
  return new Map(
    superseded(store).flatMap(({ id, kind, trashed }) => {
      const end = trashed || going.has(id) ? null : endedIn(store, id, going);
      return end !== null && going.has(end) ? [[id, kind] as const] : [];
    }),
  );
}

/** Whether a live record that the import created is not what it wrote any more. */
function editedSince(store: Store, { kind, id, fields }: UndoItem): boolean {
  const facts = liveFacts(store, kind, id);
  if (!facts) return false;
  for (const [field, now] of Object.entries(facts.values) as [Field, string][]) {
    // An import of before priorities said nothing of one: it wrote none.
    const wrote = fields[field]?.wrote ?? (field === "priority" ? fieldHash("") : undefined);
    if (wrote === undefined || fieldHash(now) === wrote) continue;
    // The same person, merged into another contact since.
    if (field !== "report" && field !== "asked") return true;
    const was = mergedPeople(store).find(({ uuid }) => fieldHash(uuid) === wrote);
    if (!was || personNamed(store, now) !== person(store, was.id)) return true;
  }
  if (kind === "question" || kind === "note") return facts.locked;
  if (isKnowledge(kind)) return fieldHash(liveValue(store, id)) !== (fields.live?.wrote ?? fieldHash("live"));
  // The person was told since.
  return fieldHash(reportedValue(store, kind, id)) !== (fields.reported?.wrote ?? fieldHash(""));
}

/**
 * The values of an updated record that go back, and how many stay. One the
 * person already put back is neither. `again`: a knowledge entry that is live
 * again whoever superseded it.
 */
function valuesBack(store: Store, item: UndoItem, again: boolean): { fields: Values; kept: number } {
  const { kind, id, fields: known } = item;
  // The verified date goes with its body, below. Not reported before: nothing of it to put back.
  const olds = knownOf(known).flatMap(([field, { old, wrote }]) =>
    old === undefined || field === "verified" || (field === "reported" && old === "") ? [] : [{ field, old, wrote }],
  );
  const facts = liveFacts(store, kind, id);
  // In the trash: left as the person left it.
  if (!facts) return { fields: {}, kept: olds.length };
  const fields: Values = {};
  let kept = 0;
  let live = again;
  if (!again && known.live) {
    const now = liveValue(store, id);
    live = known.live.old !== undefined && now !== known.live.old && fieldHash(now) === known.live.wrote;
  }
  if (live) fields.live = "live";
  // Settled since (answered, filed, replaced or retired): as the run that finds
  // one leaves it, except an entry that is live again.
  const settled = facts.locked && !live;
  // Told to the person the import named: that mark is theirs, so that person stays.
  const told = known.report !== undefined && reportedValue(store, kind, id) !== "";
  for (const { field, old: before, wrote } of olds) {
    if (field === "live" && live) continue;
    const now = valueNow(store, item, facts, field, before);
    const old = asNow(store, field, before);
    if (now === old) continue;
    if (now === null || settled || fieldHash(now) !== wrote || (field === "report" && told)) kept++;
    else if ((field === "report" || field === "asked") && old !== "" && !canBeNamed(store, old, recordOf(item))) kept++;
    else fields[field] = old;
  }
  // What was known of the old text comes back with it, whoever verified the import's since.
  if (fields.body !== undefined && known.verified?.old !== undefined) fields.verified = known.verified.old;
  // The mark is about the person it was made for: it goes back only where they are named again.
  const before = known.report?.old;
  const stillNamed = before !== undefined && asNow(store, "report", before) === facts.values.report;
  if (fields.reported !== undefined && fields.report === undefined && !stillNamed) {
    delete fields.reported;
    kept++;
  }
  return { fields, kept };
}

/** The person with this UUID is live and seen from the record. */
function canBeNamed(store: Store, uuid: string, record: RecordRef): boolean {
  const id = personNamed(store, uuid);
  const found = id === null ? null : ifThere(() => contact(store, id));
  return found !== null && isVisible(found.level, place(store, record));
}

/**
 * Whether something that stays names a contact the import created: a live
 * record as it will be once its values are back, or a contact of the person's
 * merged into this one.
 */
function namedByWhatStays(store: Store, id: number, rows: Rows, { items, reverts }: Plan): boolean {
  // Its level goes: so does it, as when that level is deleted.
  const { projectId, epicId } = contact(store, id).level;
  if (epicId !== null && holds(rows, { kind: "epic", id: epicId })) return false;
  if (epicId === null && projectId !== null && holds(rows, { kind: "project", id: projectId })) return false;
  const uuid = uuidOf(store, { kind: "contact", id });
  const named = new Map(reverts.map((r) => [refId(recordOf(r)), r.fields.report ?? r.fields.asked]));
  if (reverts.some((r) => named.get(refId(recordOf(r))) === uuid && !holds(rows, recordOf(r)))) return true;
  if (contactUses(store, id).some(({ record }) => !holds(rows, record) && named.get(refId(record)) === undefined)) {
    return true;
  }
  const its = new Set(items.filter((i) => i.kind === "contact" && i.action === "created").map((i) => i.id));
  return mergedPeople(store).some((merged) => !its.has(merged.id) && person(store, merged.id) === id);
}

// ---- writing ----

/**
 * Undoes an import if it still does what `expected` says, for the entries of
 * the settings file excepted: they were read before the lock. False when the
 * numbers moved, with nothing written.
 */
export const undoRows = (store: Store, id: number, expected: UndoPreview, author: Author): boolean => {
  if (isAgent(author)) throw invalid("only the user undoes an import");
  const done = store.write(() => {
    const plan = undoPlan(store, id);
    const { link } = plan.preview;
    if (link && expected.link) {
      const { settings, settingsKept, unreachable } = expected.link;
      Object.assign(link, { settings, settingsKept, unreachable });
    } else if (link && !link.unlinked) plan.preview.link = null;
    if (!isDeepStrictEqual(plan.preview, expected)) return false;
    if (plan.preview.blocked) throw invalid(blockedReason(id, plan.preview.blocked));

    const { uuid, projectId } = importRecord(store, id);
    // One time for all of it: a restore knows by it what the undo made live.
    const now = Date.now();
    for (const revert of plan.reverts) putBack(store, revert, author);
    // Before the records go: only a live one can be read.
    const released = plan.items.map((item) => noLongerIts(store, item));
    // Read again: the values put back left events in the timelines.
    for (const [table, ids] of liveUnder(store, plan.roots)) {
      store.run(
        `UPDATE ${table} SET deleted_at = ?, deleted_by = ?, deleted_batch = ?
         WHERE id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL`,
        ...[now, author, uuid, JSON.stringify([...ids])],
      );
    }
    plan.items.forEach((item, i) => {
      releaseKey(store, { id, projectId }, item);
      const fields = released[i];
      if (fields) saveFields(store, id, item, fields);
    });
    store.run(
      "UPDATE imports SET undone_at = ?, undone_by = ?, seen_at = ?, purged = 0 WHERE id = ?",
      ...[now, author, now, id],
    );
    // The notice offers the undo: it closes with it (components-app.md 5).
    closeImportNotice(store, id);
    return true;
  });
  refreshLinkIndex(store);
  return done;
};

/** `<ms> <author>`, as `reported` and `verified` hold it. */
function mark(text: string | undefined): { at: number; by: Author | null } | null {
  const [at = "", by = ""] = text?.split(" ") ?? [];
  return /^\d+$/.test(at) ? { at: Number(at), by: AUTHORS.find((author) => author === by) ?? null } : null;
}

/** Writes the values back as ordinary edits, each in its history. */
function putBack(store: Store, { kind, id, fields }: Revert, author: Author): void {
  if (!isKnowledge(kind)) {
    patchRecord(store, kind, id, fields, author);
    const was = mark(fields.reported);
    if (!was || (kind !== "epic" && kind !== "topic")) return;
    // Reported again, by whom and when it was before.
    setReported(store, { record: { kind, id }, reported: true }, author);
    store.run(
      `UPDATE ${tableOfRecord({ kind, id })} SET reported_at = ?, reported_by = ? WHERE id = ?`,
      was.at,
      was.by,
      id,
    );
    return;
  }
  if (fields.live !== undefined) makeLive(store, id, author);
  const { title, summary, body } = fields;
  const patch: KbPatch = {
    ...(title !== undefined && { title }),
    ...(summary !== undefined && { summary }),
    ...(body !== undefined && { edit: { type: "body", text: body } }),
  };
  updateKb(store, id, patch, author);
  const verified = mark(fields.verified);
  if (verified) {
    store.run("UPDATE kb_entries SET verified_at = ?, verified_by = ? WHERE id = ?", verified.at, verified.by, id);
  }
  if (fields.file === undefined) return;
  const { folder, path, linked, blob } = JSON.parse(fields.file) as FileVersion;
  const link = `entry_id = ? AND kind = 'file' AND target_text = ? AND folder_id = (SELECT id FROM folders WHERE uuid = ?)`;
  if (linked) store.run(`UPDATE kb_links SET blob = ? WHERE ${link}`, blob, id, path, folder);
  else store.run(`DELETE FROM kb_links WHERE ${link}`, id, path, folder);
}

/**
 * Gives up a key the import bound, or hands it back to the import that held
 * it, with the hashes it had then: the next run compares with those.
 */
function releaseKey(store: Store, of: { id: number; projectId: number }, item: UndoItem): void {
  const { key, bound, previous, base } = item;
  if (key === null) return;
  const held = store.value<string>(
    "SELECT fields FROM import_keys WHERE project_id = ? AND key = ? AND import_id = ?",
    of.projectId,
    key,
    of.id,
  );
  if (held === undefined) return;
  if (bound || previous === null) {
    store.run("DELETE FROM import_keys WHERE project_id = ? AND key = ?", of.projectId, key);
    return;
  }
  const hashes: Partial<Record<Field, string>> = JSON.parse(held);
  for (const [field, { wrote, was }] of knownOf(item.fields)) {
    // Given back at an earlier undo: the hash there is the holder's own.
    if (wrote === "") continue;
    if (was === undefined) delete hashes[field];
    else hashes[field] = was;
  }
  // The derived key it replaced comes back under its own name.
  store.run(
    `UPDATE import_keys SET import_id = ?, fields = ? ${base === null ? "" : ", key = ?, derived = 1, base = NULL"}
     WHERE project_id = ? AND key = ?`,
    ...[previous, JSON.stringify(hashes), ...(base === null ? [] : [base]), of.projectId, key],
  );
}
