/**
 * The write of an agreed outline (ADR 0020, 3 and 5), in one transaction. The
 * plan comes from `agent/fill`: its shape is trusted, its freshness is not, so
 * the caller computes it again inside the `write` that holds this one. Records
 * are written by the modules' own commands: every rule of a normal write holds.
 */
import { type IsoDate, parseIsoDate } from "../date.ts";
import { invalid } from "../error.ts";
import {
  type Author,
  type ImportCounts,
  type ImportKind,
  type KbPairKind,
  type Owner,
  type RecordRef,
  recordOfImport,
  type Status,
} from "../model.ts";
import { MS_PER_DAY, newUuid } from "../time.ts";
import { addFolder } from "./folders.ts";
import {
  type Field,
  factsOf,
  fieldHash,
  fileValue,
  type ImportAction,
  isKnowledge,
  type Known,
  type KnownFields,
  liveValue,
  nextPart,
  reportedValue,
  uuidOf,
  type Values,
  verifiedValue,
} from "./imports.ts";
import { personNamed } from "./imports-people.ts";
import { create as createKb, type KbContext, type KbPatch, entry as knowledge, update as updateKb } from "./kb.ts";
import { log as logKb } from "./kb-log.ts";
import { setPairState } from "./kb-pairs.ts";
import { supersede } from "./kb-states.ts";
import { addNote, updateNote } from "./notes.ts";
import { createContact, setReportTo, updateContact } from "./people.ts";
import { ask, editQuestion, question, setExpected } from "./questions.ts";
import {
  createEpic,
  createProject,
  createTopic,
  project,
  setDue,
  updateEpic,
  updateProject,
  updateTopic,
} from "./records.ts";
import { markSeen, unread } from "./seen.ts";
import type { Store } from "./store.ts";
import { entry, log, type NewEntry, systemEvent, updateEntry } from "./timeline.ts";

/** Another line of the same plan, by its index. */
export interface Line {
  line: number;
}
/** A person is named by UUID, or is a contact line of the same plan. */
export type PlanValue = string | Line;
export type PlanFields = Partial<Record<Field, PlanValue>>;

/** What a create or an update writes. */
export interface Writing {
  fields: PlanFields;
  /** Entries: the day it is dated. */
  date?: IsoDate;
  /** Knowledge: the pairs kept apart on purpose. */
  keep?: { with: number | Line; kind: KbPairKind }[];
  /** Knowledge: what it replaces. */
  supersedes?: number[];
  /** Knowledge: the repository file its key names, and its git blob. */
  file?: { path: string; blob: string | null };
}

export type PlanAction =
  | { type: "create"; write: Writing }
  /** `before`: the values it had when the plan was made. */
  | { type: "update"; id: number; write: Writing; before: Values }
  /** Binds the key and changes nothing. */
  | { type: "adopt"; id: number }
  | { type: "unchanged"; id: number }
  /** Not touched, nor anything under it: its record is in the trash. */
  | { type: "skip" };

export interface PlanItem {
  /** In the outline, from 1. */
  line: number;
  kind: ImportKind;
  /** Null for a line that only names a record. */
  key: { text: string; derived: boolean } | null;
  /** The derived key the record is known by so far, which a source key replaces. */
  base: string | null;
  /** Null: the project. */
  parent: Owner | Line | null;
  action: PlanAction;
  /** Values left alone because they were changed in Acta since. */
  kept: number;
}

/** Everything one write does: the staleness check compares it whole. */
export interface ImportPlan {
  /** The import it continues. */
  batch: number | null;
  /** Null: the first item creates the project. */
  projectId: number | null;
  /** The folder a new project is linked to: the repository's root, canonical. */
  link: { root: string; keepMemory: boolean } | null;
  /** The folder `file:` keys are relative to, in a linked project. */
  folderId: number | null;
  source: string;
  items: PlanItem[];
}

export interface ImportContext {
  session: string | null;
  branch: string | null;
}

type Ids = Partial<Record<ImportKind, number[]>>;

export interface Imported {
  importId: number;
  part: number;
  projectId: number;
  /** The folder it linked. */
  folderId: number | null;
  created: Ids;
  updated: Ids;
  adopted: Ids;
  kept: number;
}

/** Kind by kind, so ids are contiguous and a parent or a person exists before what names it. */
const ORDER: ImportKind[] = ["project", "contact", "epic", "topic", "question", "entry", "note", "memory", "document"];
const turn = (kind: ImportKind) => ORDER.indexOf(kind === "document" ? "memory" : kind);

const textOf = (fields: PlanFields, field: Field) => {
  const value = fields[field];
  return typeof value === "string" ? value : "";
};
const isLine = (value: unknown): value is Line => typeof value === "object" && value !== null && "line" in value;

function dayIn(fields: PlanFields): IsoDate | null {
  const text = textOf(fields, "due");
  const day = parseIsoDate(text);
  if (text && !day) throw invalid(`not a date: ${text}`);
  return day;
}

/** The person a field names, or null; `idOf` gives the records the plan's lines became. */
function personIn(store: Store, fields: PlanFields, field: Field, idOf: (line: Line) => number): number | null {
  const value = fields[field];
  if (isLine(value)) return idOf(value);
  if (!value) return null;
  const id = personNamed(store, value);
  if (id === null) throw invalid("not a contact");
  return id;
}

const add = (ids: Ids, kind: ImportKind, id: number) => {
  ids[kind] = [...(ids[kind] ?? []), id];
};
const countsOf = (ids: Ids): string =>
  JSON.stringify(Object.fromEntries(Object.entries(ids).map(([kind, list]) => [kind, list.length])) as ImportCounts);

/** Writes a plan, as a new import or another part of one. Everything or nothing. */
export const writeImport = (store: Store, plan: ImportPlan, context: ImportContext, author: Author): Imported =>
  store.write(() => new Writer(store, plan, context, author).run());

class Writer {
  readonly #store: Store;
  readonly #plan: ImportPlan;
  readonly #context: ImportContext;
  readonly #author: Author;
  /** What each line became. */
  readonly #ids: (number | undefined)[] = [];
  #folderId: number | null;
  #uuid = "";
  readonly #done: Imported;
  /** Topics that a question or an entry was added to. */
  readonly #touched = new Set<number>();

  constructor(store: Store, plan: ImportPlan, context: ImportContext, author: Author) {
    this.#store = store;
    this.#plan = plan;
    this.#context = context;
    this.#author = author;
    this.#folderId = plan.folderId;
    const kept = plan.items.reduce((n, item) => n + item.kept, 0);
    const none = { created: {}, updated: {}, adopted: {} };
    this.#done = { importId: 0, part: 1, projectId: plan.projectId ?? 0, folderId: null, ...none, kept };
  }

  run(): Imported {
    const store = this.#store;
    const { batch, projectId, items, source } = this.#plan;
    const started = Date.now();
    const unreadBefore = new Set(unread(store).topics);
    // The import points at its project.
    if (projectId === null) this.#newProject();
    else project(store, projectId);
    if (batch === null) this.#newImport(started);
    else {
      this.#done.part = nextPart(store, batch, this.#done.projectId);
      this.#done.importId = batch;
    }
    const { importId, part } = this.#done;
    this.#uuid = store.value<string>("SELECT uuid FROM imports WHERE id = ?", importId) as string;

    const inTurn = [...items.entries()].sort(([i, a], [j, b]) => turn(a.kind) - turn(b.kind) || i - j);
    for (const [i, item] of inTurn) this.#item(item, i);

    const now = Date.now();
    store.run(
      `INSERT INTO import_parts (import_id, part, session, source, started_at, written_at, created, updated, kept)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...[importId, part, this.#context.session, source, started, now],
      ...[countsOf(this.#done.created), countsOf(this.#done.updated), this.#done.kept],
    );
    store.run("UPDATE imports SET written_at = ? WHERE id = ?", now, importId);

    // The import is the one unread thing: its records are read already. A
    // topic it only added to stays unread if it was.
    for (const ids of [this.#done.created, this.#done.updated]) {
      for (const [kind, list] of Object.entries(ids)) {
        for (const id of list) markSeen(store, recordOfImport(kind as ImportKind, id));
      }
    }
    for (const id of this.#touched) if (!unreadBefore.has(id)) markSeen(store, { kind: "topic", id });
    return this.#done;
  }

  #newProject(): void {
    const { items, link, batch } = this.#plan;
    const [first] = items;
    if (first?.kind !== "project" || first.action.type !== "create" || !link || batch !== null) {
      throw invalid("a new project needs its line, first, and its link");
    }
    const { fields } = first.action.write;
    const input = { title: textOf(fields, "title"), description: textOf(fields, "description") };
    const id = createProject(this.#store, input, this.#author);
    this.#setDue({ level: "project", id }, fields);
    this.#ids[0] = id;
    this.#done.projectId = id;
    this.#folderId = addFolder(this.#store, { owner: { level: "project", id }, path: link.root }, this.#author);
    this.#done.folderId = this.#folderId;
  }

  #newImport(now: number): void {
    const { projectId, link } = this.#plan;
    this.#done.importId = this.#store.run(
      `INSERT INTO imports (uuid, project_id, author, session, created_at, written_at, created_project, folder_id,
                            folder_path, keep_memory) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...[newUuid(now), this.#done.projectId, this.#author, this.#context.session, now, now],
      ...[projectId === null ? 1 : 0, this.#done.folderId, link?.root ?? null, link?.keepMemory ? 1 : 0],
    ).id;
  }

  #idOf = ({ line }: Line): number => {
    const id = this.#ids[line];
    if (id === undefined) throw invalid("a line it names was not written");
    return id;
  };

  #ownerOf(parent: PlanItem["parent"]): Owner {
    const top: Owner = { level: "project", id: this.#done.projectId };
    if (!isLine(parent)) return parent ?? top;
    const kind = this.#plan.items[parent.line]?.kind;
    return kind === "epic" || kind === "topic" ? { level: kind, id: this.#idOf(parent) } : top;
  }

  #touch({ level, id }: Owner): void {
    if (level === "topic") this.#touched.add(id);
  }

  #setDue(record: Owner, fields: PlanFields): void {
    const dueOn = dayIn(fields);
    if (dueOn) setDue(this.#store, { record, dueOn }, this.#author);
  }

  #item(item: PlanItem, i: number): void {
    const store = this.#store;
    const { kind, action } = item;
    if (action.type === "skip") return;
    if (action.type === "create") {
      // The project came before the import.
      const id = this.#ids[i] ?? this.#create(item, action.write);
      this.#ids[i] = id;
      add(this.#done.created, kind, id);
      if (kind === "topic") this.#nameImport(id);
      const values = Object.entries(factsOf(store, kind, id).values);
      const known = values.map(([field, value]) => [field, { wrote: fieldHash(value) } satisfies Known]);
      this.#save(item, id, "created", Object.fromEntries(known));
      return;
    }
    this.#ids[i] = action.id;
    if (action.type === "adopt") {
      add(this.#done.adopted, kind, action.id);
      this.#save(item, action.id, "adopted", {});
    } else if (action.type === "update") {
      this.#update(item, action);
      add(this.#done.updated, kind, action.id);
    }
  }

  /** One creation event, which names the import; what the topic was created with is not a change. */
  #nameImport(topicId: number): void {
    this.#store.run("DELETE FROM entries WHERE topic_id = ? AND kind = 'system' AND event <> 'created'", topicId);
    this.#store.run(
      `UPDATE entries SET event = 'import_created', old_value = ?, new_value = ? WHERE topic_id = ? AND kind = 'system'`,
      this.#plan.source,
      this.#uuid,
      topicId,
    );
  }

  #create(item: PlanItem, writing: Writing): number {
    const store = this.#store;
    const author = this.#author;
    const { projectId } = this.#done;
    const { fields } = writing;
    const text = (field: Field) => textOf(fields, field);
    const who = (field: Field) => personIn(store, fields, field, this.#idOf);
    const owner = this.#ownerOf(item.parent);
    /** What a new epic or topic has beyond its first write. */
    const complete = (record: RecordRef & Owner, setState: () => void) => {
      if (text("state")) setState();
      this.#setDue(record, fields);
      const contactId = who("report");
      if (contactId !== null) setReportTo(store, { record, contactId }, author);
      return record.id;
    };
    switch (item.kind) {
      case "project":
        throw invalid("an import creates one project, first");
      case "contact": {
        const id = createContact(store, { name: text("title"), level: { projectId, epicId: null } }, author);
        const [jobTitle, company] = [text("job"), text("company")];
        // Only here, at creation (ADR 0020, 9).
        if (jobTitle || company) updateContact(store, id, { jobTitle, company }, author);
        return id;
      }
      case "epic": {
        const id = createEpic(store, { projectId, title: text("title"), description: text("description") }, author);
        return complete({ kind: "epic", level: "epic", id }, () =>
          updateEpic(store, id, { state: text("state") }, author),
        );
      }
      case "topic": {
        const id = createTopic(
          store,
          {
            projectId,
            epicId: owner.level === "epic" ? owner.id : null,
            title: text("title"),
            description: text("description"),
            status: (text("status") || "planned") as Status,
          },
          author,
        );
        return complete({ kind: "topic", level: "topic", id }, () =>
          updateTopic(store, id, { state: text("state") }, author),
        );
      }
      case "question":
        this.#touch(owner);
        return ask(store, { owner, text: text("text"), askedTo: who("asked"), expectedOn: dayIn(fields) }, author);
      case "entry": {
        if (owner.level !== "topic") throw invalid("an entry goes under a topic");
        this.#touch(owner);
        const { id } = log(
          store,
          { topicId: owner.id, kind: text("type") as NewEntry["kind"], text: text("text") },
          author,
        );
        if (writing.date) {
          // Noon UTC of its day: on that day of the timeline in nearly every zone.
          const at = Math.min(Date.parse(`${writing.date}T00:00:00Z`) + MS_PER_DAY / 2, Date.now());
          store.run("UPDATE entries SET created_at = ?, updated_at = ? WHERE id = ?", at, at, id);
        }
        return id;
      }
      case "note":
        return addNote(store, { projectId, text: text("text") }, author);
      case "memory":
      case "document": {
        const input = { owner, kind: item.kind, title: text("title"), summary: text("summary"), body: text("body") };
        const olds = writing.supersedes ?? [];
        const id =
          olds.length > 0
            ? supersede(store, { create: input }, olds, author, this.#sources(writing)).id
            : createKb(store, input, author, this.#sources(writing));
        this.#byImport(id, 1);
        this.#settle(item, id, writing);
        return id;
      }
    }
  }

  #sources({ file }: Writing): KbContext {
    const folderId = this.#folderId;
    return {
      ...this.#context,
      ...(file && folderId !== null && { sources: [{ type: "file", folderId, ...file }] }),
    };
  }

  #byImport(id: number, rev: number): void {
    this.#store.run("UPDATE kb_revisions SET change = 'import' WHERE entry_id = ? AND rev = ?", id, rev);
  }

  #update(item: PlanItem, { id, write, before }: Extract<PlanAction, { type: "update" }>): void {
    const store = this.#store;
    const { kind } = item;
    const { fields, file } = write;
    const folderId = this.#folderId;
    const named =
      file && folderId !== null ? { folder: uuidOf(store, { kind: "folder", id: folderId }), path: file.path } : null;
    /** What the write changes beside the fields it names. */
    const beside = (): Values => ({
      ...(fields.report !== undefined && { reported: reportedValue(store, kind, id) }),
      ...(isKnowledge(kind) && fields.body !== undefined && { verified: verifiedValue(store, id) }),
      ...(named && { file: fileValue(store, id, named) }),
    });
    const olds = { ...before, ...beside() };
    if (isKnowledge(kind)) this.#updateKnowledge(item, id, write);
    else {
      patchRecord(store, kind, id, fields, this.#author, this.#idOf);
      if (kind === "question") this.#touch(question(store, id).owner);
      if (kind === "entry") this.#touch({ level: "topic", id: entry(store, id).topicId });
    }
    if (kind === "topic") {
      const event = { kind: "import_updated", old: this.#plan.source, new: this.#uuid } as const;
      systemEvent(store, id, event, this.#author, Date.now());
    }
    const now = { ...factsOf(store, kind, id).values, ...beside() };
    const known: KnownFields = {};
    for (const [field, old] of Object.entries(olds) as [Field, string][]) {
      const wrote = now[field] ?? "";
      if (field !== "file" || wrote !== old) known[field] = { old, wrote: fieldHash(wrote) };
    }
    this.#save(item, id, "updated", known);
  }

  #updateKnowledge(item: PlanItem, id: number, writing: Writing): void {
    const store = this.#store;
    const { fields, file, supersedes: olds = [] } = writing;
    const { rev: before } = knowledge(store, id);
    const patch: KbPatch = {
      expectedRev: before,
      ...(fields.title !== undefined && { title: textOf(fields, "title") }),
      ...(fields.summary !== undefined && { summary: textOf(fields, "summary") }),
      ...(fields.body !== undefined && { edit: { type: "body", text: textOf(fields, "body") } }),
    };
    if (file) {
      // The same file, read again: its blob is the new one.
      store.run(
        "DELETE FROM kb_links WHERE entry_id = ? AND kind = 'file' AND folder_id IS ? AND target_text = ?",
        id,
        this.#folderId,
        file.path,
      );
    }
    const context = this.#sources(writing);
    const rev =
      olds.length > 0
        ? supersede(store, { id, patch }, olds, this.#author, context).rev
        : updateKb(store, id, patch, this.#author, context);
    if (rev > before) this.#byImport(id, rev);
    this.#settle(item, id, writing);
  }

  /** What the outline settled for a memory: the pairs kept apart, and what it replaced, live again after an undo. */
  #settle(item: PlanItem, id: number, { keep = [], supersedes = [] }: Writing): void {
    const store = this.#store;
    const { session } = this.#context;
    for (const { with: other, kind } of keep) {
      const otherId = isLine(other) ? this.#ids[other.line] : other;
      // A line further down keeps the pair from its side.
      if (otherId === undefined) continue;
      setPairState(store, id, otherId, kind, "distinct", this.#author);
      logKb(store, { event: "kept_both", entryId: id, otherId, session }, this.#author);
    }
    for (const old of supersedes) {
      logKb(store, { event: "superseded", entryId: old, otherId: id, session }, this.#author);
      const live = { old: "live", wrote: fieldHash(liveValue(store, old)) };
      const line = { ...item, kind: knowledge(store, old).kind, key: null, base: null };
      this.#save(line, old, "superseded", { live });
    }
  }

  /** The item's row and its key. A record written twice keeps its first action and the values from before the import. */
  #save({ kind, key, base: replaced }: PlanItem, id: number, action: ImportAction, fields: KnownFields): void {
    const store = this.#store;
    const { projectId, importId, part } = this.#done;
    const base = key ? replaced : null;
    if (key && base !== null) {
      // The derived key it held becomes the source's, in place.
      store.run(
        "UPDATE import_keys SET key = ?, derived = 0 WHERE project_id = ? AND key = ?",
        key.text,
        projectId,
        base,
      );
    }
    const binding = key
      ? store.get<{ fields: string; importId: number }>(
          "SELECT fields, import_id AS importId FROM import_keys WHERE project_id = ? AND key = ?",
          projectId,
          key.text,
        )
      : undefined;
    const held: Partial<Record<Field, string>> = binding ? JSON.parse(binding.fields) : {};
    for (const [field, known] of Object.entries(fields) as [Field, Known][]) {
      const was = held[field];
      if (was !== undefined) known.was = was;
    }
    if (key) {
      const wrote = Object.fromEntries(Object.entries(fields).map(([field, known]) => [field, known.wrote]));
      store.run(
        `INSERT INTO import_keys (project_id, key, derived, kind, record_id, import_id, fields, base)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (project_id, key) DO UPDATE SET import_id = excluded.import_id, fields = excluded.fields,
           base = coalesce(base, excluded.base)`,
        ...[projectId, key.text, key.derived ? 1 : 0, kind, id, importId],
        ...[JSON.stringify({ ...held, ...wrote }), base],
      );
    }
    const earlier = store.get<{ action: ImportAction; fields: string }>(
      "SELECT action, fields FROM import_items WHERE import_id = ? AND kind = ? AND record_id = ?",
      importId,
      kind,
      id,
    );
    for (const [field, known] of Object.entries(earlier ? JSON.parse(earlier.fields) : {}) as [Field, Known][]) {
      const now = fields[field];
      if (!now) fields[field] = known;
      // One that an undo put back is written anew by this part.
      else if (known.wrote !== "") {
        fields[field] = {
          wrote: now.wrote,
          ...(known.old !== undefined && { old: known.old }),
          ...(known.was !== undefined && { was: known.was }),
        };
      }
    }
    // An adopted record updated by a later part is an update.
    const kept =
      earlier?.action === "created" || (earlier?.action === "updated" && action === "adopted")
        ? earlier.action
        : action;
    const previous = binding && binding.importId !== importId ? binding.importId : null;
    store.run(
      `INSERT INTO import_items (import_id, kind, record_id, part, action, key, derived, bound, previous_import,
                                 fields, base)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (import_id, kind, record_id) DO UPDATE SET action = excluded.action, fields = excluded.fields,
         key = CASE WHEN key IS NULL OR excluded.base IS NOT NULL THEN excluded.key ELSE key END,
         derived = CASE WHEN key IS NULL OR excluded.base IS NOT NULL THEN excluded.derived ELSE derived END,
         previous_import = CASE WHEN key IS NULL THEN excluded.previous_import ELSE previous_import END,
         bound = max(bound, excluded.bound), base = coalesce(base, excluded.base)`,
      ...[importId, kind, id, part, kept, key?.text ?? null, key?.derived ? 1 : 0],
      ...[key && !binding ? 1 : 0, previous, JSON.stringify(fields), base],
    );
  }
}

/**
 * Writes these fields of a record by the modules' own commands. The undo
 * writes the values from before with it too. Knowledge has its own writes.
 */
export function patchRecord(
  store: Store,
  kind: ImportKind,
  id: number,
  fields: PlanFields,
  author: Author,
  idOf: (line: Line) => number = () => {
    throw invalid("no line here");
  },
): void {
  const text = <K extends Field>(...names: K[]): Partial<Record<K, string>> =>
    Object.fromEntries(names.filter((f) => fields[f] !== undefined).map((f) => [f, textOf(fields, f)])) as Partial<
      Record<K, string>
    >;
  const has = (field: Field) => fields[field] !== undefined;
  const who = (field: Field) => personIn(store, fields, field, idOf);
  switch (kind) {
    case "project":
      updateProject(store, id, text("title", "description"), author);
      break;
    case "epic":
      updateEpic(store, id, text("title", "description", "state"), author);
      break;
    case "topic": {
      const { status, ...patch } = text("title", "description", "state", "status");
      updateTopic(store, id, { ...patch, ...(status && { status: status as Status }) }, author);
      break;
    }
    case "question":
      editQuestion(store, { id, ...text("text"), ...(has("asked") && { askedTo: who("asked") }) }, author);
      if (has("due")) setExpected(store, { id, expectedOn: dayIn(fields) }, author);
      return;
    case "note":
      updateNote(store, { id, text: textOf(fields, "text") }, author);
      return;
    case "entry": {
      const cur = entry(store, id);
      const { type = cur.kind, text: body = cur.text } = text("type", "text");
      updateEntry(store, { id, kind: type as NewEntry["kind"], text: body }, author);
      return;
    }
    default:
      throw invalid("an import does not change this record");
  }
  if (has("due")) setDue(store, { record: { level: kind, id }, dueOn: dayIn(fields) }, author);
  if (has("report")) setReportTo(store, { record: { kind, id }, contactId: who("report") }, author);
}
