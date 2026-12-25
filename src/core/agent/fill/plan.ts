/**
 * From a parsed outline to what a write would do (ADR 0020, 2 and 3): keys,
 * people, duplicates and files resolved against the store, nothing written.
 * The dry run and the write compute the same plan, so comparing the two says
 * whether anything moved in between. Synchronous, so that it can be made once
 * more under the write lock.
 */
import fs from "node:fs";
import path from "node:path";
import { addDays, today } from "../../date.ts";
import { ActaError, ifThere, invalid } from "../../error.ts";
import { compare as compareText, type MemoryText, type Profile, profile, type Verdict } from "../../kb-quality.ts";
import {
  type ImportKind,
  isVisible,
  type KbKind,
  type KbPairKind,
  type Owner,
  ownerId,
  type Place,
  parseShortId,
  recordOfImport,
  refId,
  shortId,
} from "../../model.ts";
import {
  documentWithBody,
  type Field,
  fieldHash,
  type ImportKey,
  importKeys,
  liveFacts,
  nextPart,
  purgedKeys,
  SOURCE_MAX,
  uuidOf,
  type Values,
} from "../../store/imports.ts";
import type { ImportPlan, Line, PlanFields, PlanItem, PlanValue, Writing } from "../../store/imports-write.ts";
import { entry as knowledge } from "../../store/kb.ts";
import { check, pairKindOf } from "../../store/kb-pairs.ts";
import { contact, contactsVisible } from "../../store/people.ts";
import { topic } from "../../store/records.ts";
import type { Store } from "../../store/store.ts";
import { personKey } from "../../text.ts";
import { cleanPath } from "../kb-write.ts";
import { clip, clipLine, defuse, Fence, oneLine } from "../render.ts";
import type { Body } from "./file.ts";
import { DERIVED, isKnowledgeLine, type OutlineLine, titleOf, wordOf } from "./parse.ts";

/** Where a plan is made from. */
export interface Env {
  store: Store;
  /** The bound project; null in a session bound to none. */
  projectId: number | null;
  /** The attached folder that `file:` keys belong to. */
  folderId: number | null;
  /** The repository's root, in stored form. */
  root: string;
  /** The checkout that `file:` keys name files of. */
  checkout: string;
  /** The blobs of those files at `HEAD`. */
  blobs: ReadonlyMap<string, string | null>;
  read(file: string): Body;
}

/** A problem of the dry run. A blocking one keeps the plan from being written. */
export interface Note {
  line: number;
  text: string;
  blocking: boolean;
}

/** A file read for a document, in which lines look like secrets or whose line says `secrets checked`. */
export interface FileRead {
  line: number;
  /** The file itself, and as the outline names it. */
  file: string;
  shown: string;
  hash: string;
  /** The lines that look like secrets. Never what they hold. */
  secrets: number[];
  checked: boolean;
}

/** The plan, and what the dry run says about it. */
export interface Planned {
  plan: ImportPlan;
  notes: Note[];
  /** Record lines by kind, without those that only name a record. */
  counts: Partial<Record<ImportKind, number>>;
  existingContacts: number[];
  /** The newest import that wrote a record this outline names again. */
  rerunOf: number | null;
  unchanged: number;
  updated: number;
  kept: number;
  /** Keys of the project that this outline does not name. */
  otherKeys: number;
  /** Lines whose record was deleted for good. */
  purged: number;
  reads: FileRead[];
}

export const isBlocked = ({ notes }: Planned) => notes.some((note) => note.blocking);
/** Whether a write would do anything. */
export const writes = ({ plan }: Planned) =>
  plan.items.some(({ action }) => action.type !== "unchanged" && action.type !== "skip");
/** Everything the write would do, every value and file included. */
export const planHash = ({ plan }: Planned) => fieldHash(JSON.stringify(plan));

/** An owner: one of the store, or the new record of a line. */
type Node = Owner | Line;
const isLine = (node: Node): node is Line => "line" in node;
const sameNode = (a: Node, b: Node | undefined) =>
  b !== undefined && (isLine(a) ? isLine(b) && a.line === b.line : !isLine(b) && a.level === b.level && a.id === b.id);
/** Whether one path is the start of the other. */
const inScope = (a: Node[], b: Node[]) => a.slice(0, b.length).every((node, i) => sameNode(node, b[i]));

const normal = (title: string) => oneLine(title).toLowerCase();
const kb = (id: number) => shortId("kb", id);
const nameOf = (kind: ImportKind, id: number) => refId(recordOfImport(kind, id));
const nameList = (ids: readonly number[]) =>
  [...ids.slice(0, 4).map((id) => shortId("contact", id)), ...(ids.length > 4 ? ["..."] : [])].join(", ");
const shownText = (text: string, max: number) => defuse(clipLine(text, max));

/** `line 4`, `lines 4, 9-12`: every one of them. */
export function lineList(lines: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const n of lines) {
    const last = runs.at(-1);
    if (last && last[1] + 1 === n) last[1] = n;
    else runs.push([n, n]);
  }
  return `line${lines.length === 1 ? "" : "s"} ${runs.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join(", ")}`;
}
export const lookLike = (lines: readonly number[]) =>
  lines.length === 1 ? "looks like a secret" : "look like secrets";

/** The part's source, from its keys: `notes.md`, `GitHub issues (gh)`, `repository`. */
function sourceOf(lines: readonly OutlineLine[]): string {
  const labels = lines.flatMap(({ key, head, file }) => {
    if (key === null || head.type !== "new") return file === undefined ? [] : ["repository"];
    const from = (/^[^:#]*/.exec(key)?.[0] ?? "").trim();
    if (from === "gh") return ["GitHub issues (gh)"];
    return ["todo", "file", "repo", "readme", "changelog"].includes(from) ? ["repository"] : from ? [from] : [];
  });
  return clipLine([...new Set(labels)].join(", ") || "repository", SOURCE_MAX);
}

/** The repository file a `file:` key names; null when it is no path inside the repository. */
function fileOfKey(key: string | null): string | null | undefined {
  // `file:src/lib.rs:88` names a line of it.
  const named = key?.startsWith("file:") ? key.slice("file:".length).replace(/:\d*$/, "") : undefined;
  return named === undefined ? undefined : cleanPath(named);
}

/** The files whose blobs a plan of these lines wants to know. */
export const keyedFiles = (lines: readonly OutlineLine[]): string[] =>
  lines.filter(isKnowledgeLine).flatMap(({ key }) => fileOfKey(key) ?? []);

/** What `lines` would do now. Throws what refuses the outline as a whole. */
export const planOutline = (env: Env, lines: readonly OutlineLine[], batch: number | null): Planned =>
  new Planner(env, lines, batch).plan();

/** What is in the way of a memory: a phrase, and the pair to keep. */
interface Found {
  text: string;
  with: number | Line;
  kind: KbPairKind;
}
const IN_THE_WAY: Partial<Record<Verdict, string>> = { conflict: "conflict with", duplicate: "duplicate of" };

class Planner {
  readonly #env: Env;
  readonly #store: Store;
  readonly #lines: readonly OutlineLine[];
  readonly #batch: number | null;
  /** Live bindings, by key. */
  readonly #keys: Map<string, ImportKey>;
  /** The hashes of the keys whose records were deleted for good. */
  readonly #gone: Set<string>;
  /** The lines left out for that, those under them aside. */
  readonly #purged = new Set<number>();
  readonly #reads: FileRead[] = [];
  readonly #items: PlanItem[];
  readonly #notes: Note[] = [];
  /** Contact lines by person. */
  readonly #people = new Map<string, number>();
  /** The key each line has or stands for. */
  readonly #lineKeys: string[] = [];
  /** What the derived keys under each line are made from: its key, or the derived one that key replaced. */
  readonly #bases: string[] = [];
  #rerunOf: number | null = null;

  constructor(env: Env, lines: readonly OutlineLine[], batch: number | null) {
    const { store, projectId } = env;
    if (batch !== null) {
      if (projectId === null) throw invalid("batch joins an import of this project; this folder has none yet");
      nextPart(store, batch, projectId);
    }
    this.#env = env;
    this.#store = store;
    this.#lines = lines;
    this.#batch = batch;
    this.#keys = new Map(projectId === null ? [] : importKeys(store, projectId).map((k) => [k.key, k]));
    this.#gone = projectId === null ? new Set() : purgedKeys(store, projectId);
    this.#items = lines.map(({ line, kind }) => ({
      ...{ line, kind, key: null, base: null, parent: null, kept: 0 },
      action: { type: "skip" },
    }));
  }

  plan(): Planned {
    this.#deriveKeys();
    // Contacts first: a line may name one written further down.
    const isContact = (i: number) => this.#line(i).kind === "contact";
    const all = [...this.#lines.keys()];
    for (const i of [...all.filter(isContact), ...all.filter((i) => !isContact(i))]) this.#resolveLine(i);
    this.#checkNamedTwice();
    this.#checkKnowledge();
    this.#checkSuperseded();
    this.#nameSameTitles();
    this.#nameDeleted();
    this.#attachFiles();
    return this.#summary();
  }

  #summary(): Planned {
    const { projectId, folderId, root } = this.#env;
    const news = this.#items.filter((_, i) => this.#line(i).head.type === "new");
    const ofType = (type: PlanItem["action"]["type"]) => news.filter(({ action }) => action.type === type);
    const counts: Planned["counts"] = {};
    for (const { kind } of news) counts[kind] = (counts[kind] ?? 0) + 1;
    const named = new Set([...this.#lineKeys, ...this.#bases]);
    const { link } = this.#lines[0] ?? {};
    return {
      plan: {
        ...{ batch: this.#batch, projectId, folderId },
        link: link && projectId === null ? { root, keepMemory: link.keepMemory } : null,
        source: sourceOf(this.#lines),
        items: this.#items,
      },
      notes: this.#notes.sort((a, b) => Number(b.blocking) - Number(a.blocking) || a.line - b.line),
      counts,
      existingContacts: news.flatMap(({ kind, action }) =>
        kind === "contact" && (action.type === "unchanged" || action.type === "adopt") ? [action.id] : [],
      ),
      rerunOf: this.#rerunOf === this.#batch ? null : this.#rerunOf,
      unchanged: ofType("unchanged").length,
      updated: ofType("update").length,
      kept: news.reduce((n, item) => n + item.kept, 0),
      otherKeys: [...this.#keys.values()].filter((k) => !named.has(k.key) && k.importId !== this.#batch).length,
      purged: this.#purged.size,
      reads: this.#reads,
    };
  }

  #line = (i: number) => this.#lines[i] as OutlineLine;
  #item = (i: number) => this.#items[i] as PlanItem;
  #note(i: number, text: string, blocking = false): void {
    this.#notes.push({ line: this.#line(i).line, text, blocking });
  }

  // ---- keys ----

  /**
   * `[key]`, else one derived from the kind, the parent's key and the title,
   * so that the same outline finds its records again.
   */
  #deriveKeys(): void {
    this.#lines.forEach((l, i) => {
      // The key a named record holds, or the one it is known by: not its id,
      // which is another's once the record is deleted for good.
      const own = l.head.type === "id" ? this.#ownKey(l.kind, l.head.id) : undefined;
      const known =
        l.head.type === "id" && !own
          ? `${DERIVED}${wordOf(l.kind)} ${uuidOf(this.#store, recordOfImport(l.kind, l.head.id))}`
          : null;
      let key = l.key ?? own?.key ?? known ?? "";
      if (l.head.type === "new" && l.key === null) {
        const { title } = l.head;
        const said = l.entry
          ? `${l.entry.type} ${l.entry.date} ${normal(title)}`
          : l.kind === "contact"
            ? personKey(title)
            : normal(title);
        const above = l.parent === null ? "" : this.#bases[l.parent];
        key = DERIVED + fieldHash(`${wordOf(l.kind)}\n${above}\n${l.level ?? ""}\n${said}`);
        const other = this.#lineKeys.indexOf(key);
        if (other >= 0) {
          this.#note(i, `the same title as line ${this.#line(other).line}; add a [key] or merge them`, true);
        }
      }
      // A line without the key its record was given since.
      key = [...this.#keys.values()].find((k) => k.base !== null && k.base === key)?.key ?? key;
      this.#lineKeys.push(key);
      this.#bases.push(
        l.head.type === "id" ? (own ? (own.base ?? own.key) : (known as string)) : (this.#keys.get(key)?.base ?? key),
      );
    });
  }

  /** The key a record holds. A merged contact may stand for several: the source's own first. */
  #keyOf = (kind: ImportKind, id: number): ImportKey | undefined =>
    [...this.#keys.values()]
      .filter((k) => k.kind === kind && k.id === id)
      .sort((a, b) => Number(a.derived) - Number(b.derived) || (a.key < b.key ? -1 : 1))[0];

  /**
   * The key bound to the record itself, not to a contact merged into it: a
   * merge can be taken back, and each then has its own.
   */
  #ownKey = (kind: ImportKind, id: number): ImportKey | undefined =>
    [...this.#keys.values()].find((k) => k.kind === kind && k.bound === id);

  /** Whether the record of this line's key was deleted for good; a key bound since is that record's. */
  #isDeletedForGood(i: number): boolean {
    const key = this.#lineKeys[i] ?? "";
    return !this.#keys.has(key) && this.#gone.has(fieldHash(key));
  }

  /** ` with the 2 under it`, or nothing. */
  #withUnder(i: number): string {
    const inside = new Set([i]);
    this.#lines.forEach(({ parent }, n) => {
      if (parent !== null && inside.has(parent)) inside.add(n);
    });
    return inside.size === 1 ? "" : ` with the ${inside.size - 1} under it`;
  }

  // ---- one line ----

  #resolveLine(i: number): void {
    const l = this.#line(i);
    // Under a line that is left alone, everything is.
    if (l.parent !== null && this.#item(l.parent).action.type === "skip") return;
    try {
      this.#items[i] = this.#resolve(i);
    } catch (error) {
      if (!(error instanceof ActaError)) throw error;
      this.#note(i, error.message, true);
    }
    if (l.kind !== "contact" || l.head.type !== "new") return;
    const person = personKey(l.head.title);
    const other = this.#people.get(person);
    this.#people.set(person, i);
    if (other !== undefined) this.#note(i, `the same person as line ${this.#line(other).line}`, true);
  }

  #resolve(i: number): PlanItem {
    const l = this.#line(i);
    const item: PlanItem = { ...this.#item(i), parent: this.#parent(i) };
    if (l.head.type === "id") this.#adopt(i, l.head.id, item);
    else if (this.#isDeletedForGood(i)) this.#purged.add(i);
    else if (l.head.type === "new") this.#record(i, item);
    else {
      const known = this.#keys.get(l.key ?? "");
      if (known?.kind !== l.kind) throw invalid(`no ${wordOf(l.kind)} with this key was imported here`);
      if (liveFacts(this.#store, l.kind, known.id)) item.action = { type: "unchanged", id: known.id };
      else this.#leaveInTrash(i, known.id);
    }
    return item;
  }

  /** A keyed record that someone deleted stays deleted. */
  #leaveInTrash(i: number, id: number): void {
    this.#note(i, `${nameOf(this.#line(i).kind, id)} is in Acta's trash; left there${this.#withUnder(i)}`);
  }

  /** `kind = X-n [key]`. */
  #adopt(i: number, id: number, item: PlanItem): void {
    const { kind, key } = this.#line(i);
    const { projectId } = this.#env;
    const name = nameOf(kind, id);
    if (projectId === null) throw invalid("a new project has nothing to adopt");
    const facts = liveFacts(this.#store, kind, id);
    const isHere = () => {
      if (kind === "contact") return isVisible(contact(this.#store, id).level, { projectId, epicId: null });
      if (isKnowledgeLine({ kind }) && knowledge(this.#store, id).kind !== kind) return false;
      return facts?.projectId === projectId;
    };
    if (!facts || !isHere()) throw invalid(`no ${wordOf(kind)} ${name} in this project`);
    const holder = key === null ? undefined : this.#keys.get(key);
    if (key === null || (holder?.kind === kind && holder.id === id)) {
      item.action = { type: "unchanged", id };
      return;
    }
    // One derived from its title is replaced by this one.
    const own = this.#ownKey(kind, id);
    if (own && !own.derived) throw invalid(`${name} already has another key`);
    if (holder) throw invalid(`this key is ${nameOf(holder.kind, holder.id)}'s`);
    item.key = { text: key, derived: false };
    item.base = this.#bases[i] ?? null;
    item.action = { type: "adopt", id };
  }

  /** `kind "title" ...`: a new record, or one that its key finds again. */
  #record(i: number, item: PlanItem): void {
    const l = this.#line(i);
    const { projectId } = this.#env;
    const key = this.#lineKeys[i] as string;
    const known = this.#keys.get(key);
    item.key = { text: key, derived: known?.derived ?? l.key === null };
    if (known && known.kind !== l.kind) throw invalid(`this key is ${nameOf(known.kind, known.id)}'s`);
    if (l.kind === "project") {
      if (projectId === null && !l.link) throw invalid('a new project needs "· link"');
      if (projectId !== null && known?.id !== projectId) {
        throw invalid("this folder already has its project; drop this line");
      }
    }
    if (known) {
      this.#rerun(i, known, item);
      return;
    }
    const existing = l.kind === "contact" ? this.#contactNamed(titleOf(l)) : null;
    if (existing !== null) {
      // One record, one key: it keeps the one it has.
      const held = this.#keyOf("contact", existing);
      if (held) {
        this.#lineKeys[i] = held.key;
        item.key = null;
      }
      item.action = { type: held ? "unchanged" : "adopt", id: existing };
      return;
    }
    const write = this.#values(i, item.parent);
    if (l.kind === "topic") write.fields.status ??= "planned";
    item.action = { type: "create", write };
  }

  /** The record is there already: only what the source changed since is written. */
  #rerun(i: number, known: ImportKey, item: PlanItem): void {
    const { kind } = this.#line(i);
    const { id } = known;
    const facts = liveFacts(this.#store, kind, id);
    if (!facts) {
      this.#leaveInTrash(i, id);
      item.key = null;
      return;
    }
    this.#rerunOf = Math.max(this.#rerunOf ?? 0, known.importId);
    item.action = { type: "unchanged", id };
    // Its details are the person's once it is created.
    if (kind === "contact") return;
    const { parent } = item;
    const stands: Node = parent ?? { level: "project", id: facts.projectId };
    if (kind !== "project" && !sameNode(stands, facts.parent)) {
      this.#note(i, `${nameOf(kind, id)} is under ${ownerId(facts.parent)} in Acta; not moved`);
    }
    const write = this.#values(i, parent);
    const before: Values = {};
    const fields: PlanFields = {};
    for (const [field, value] of Object.entries(write.fields) as [Field, PlanValue][]) {
      const now = facts.values[field] ?? "";
      if (value === now) continue;
      // Rewritten only while the store holds what the last import wrote.
      if (facts.locked || known.fields[field] !== fieldHash(now)) {
        item.kept++;
        continue;
      }
      before[field] = now;
      fields[field] = value;
    }
    if (Object.keys(fields).length > 0) item.action = { type: "update", id, write: { ...write, fields }, before };
  }

  // ---- where a line stands ----

  /** What a line stands for: a record of the store, or its own new one. */
  #node(i: number): Node {
    const { kind, action } = this.#item(i);
    if (!("id" in action)) return { line: i };
    return { level: kind === "epic" || kind === "topic" ? kind : "project", id: action.id };
  }

  /** The epic that a topic line's topic is in. */
  #epicOf(i: number): Node | null {
    const node = this.#node(i);
    if (isLine(node)) return this.#item(i).parent;
    const { epicId } = topic(this.#store, node.id);
    return epicId === null ? null : { level: "epic", id: epicId };
  }

  /** Where a line's record goes: under the line above it, or for knowledge at the level it names. */
  #parent(i: number): Node | null {
    const { level, parent } = this.#line(i);
    if (level === "project" || (parent === null && level === undefined)) return null;
    const above = parent === null ? null : this.#line(parent).kind;
    if (parent !== null && (level === undefined || level === above)) return this.#node(parent);
    if (parent === null || level !== "epic" || above !== "topic") throw invalid(`indent it under its ${level}`);
    const epic = this.#epicOf(parent);
    if (!epic) throw invalid("the topic above it has no epic");
    return epic;
  }

  /** The owners of a record from the project down to its own; `stands` is where it is in Acta. */
  #path(i: number, stands: Owner | undefined): Node[] {
    const { projectId } = this.#env;
    const top: Node = projectId === null ? { line: 0 } : { level: "project", id: projectId };
    const own = stands ?? this.#item(i).parent;
    if (own === null || (!isLine(own) && own.level === "project")) return [top];
    let epic: Node | null = null;
    if (!isLine(own) && own.level === "topic") {
      const { epicId } = topic(this.#store, own.id);
      epic = epicId === null ? null : { level: "epic", id: epicId };
    } else if (isLine(own) && this.#line(own.line).kind === "topic") epic = this.#epicOf(own.line);
    return [top, ...(epic ? [epic] : []), own];
  }

  // ---- people ----

  #contacts(name: string, place: Place): number[] {
    const person = personKey(name);
    return contactsVisible(this.#store, place)
      .filter(({ contact: c }) => personKey(c.name) === person)
      .map(({ contact: c }) => c.id);
  }

  /** The one contact of the project with this name, if any. */
  #contactNamed(name: string): number | null {
    const { projectId } = this.#env;
    if (projectId === null) return null;
    const found = this.#contacts(name, { projectId, epicId: null });
    if (found.length > 1) {
      throw invalid(`${found.length} contacts have this name (${nameList(found)}); write contact = C-n`);
    }
    return found[0] ?? null;
  }

  /**
   * `report` or `asked`: a contact line of the outline, else exactly one
   * visible contact. Never a new one, and in a session bound to no project
   * nothing about the contacts that exist.
   */
  #person(name: string, parent: Node | null): PlanValue {
    const uuid = (id: number) => uuidOf(this.#store, { kind: "contact", id });
    const shown = shownText(name, 40);
    const n = this.#people.get(personKey(name));
    const action = n === undefined ? undefined : this.#item(n).action;
    if (n !== undefined && action?.type === "create") return { line: n };
    if (action && "id" in action) return uuid(action.id);
    const { projectId } = this.#env;
    if (projectId === null) throw invalid(`no contact line for "${shown}" in this outline`);
    const inEpic = parent !== null && !isLine(parent) && parent.level === "epic";
    const place: Place = { projectId, epicId: inEpic ? parent.id : null };
    const id = name.includes("-") ? parseShortId("contact", name) : null;
    if (id !== null) {
      const named = ifThere(() => contact(this.#store, id));
      if (!named || !isVisible(named.level, place)) throw invalid(`no contact ${shortId("contact", id)} here`);
      return uuid(id);
    }
    const [one, ...more] = this.#contacts(name, place);
    if (one === undefined) throw invalid(`no contact "${shown}" here; add a contact line for them`);
    if (more.length > 0) {
      throw invalid(`${more.length + 1} contacts are "${shown}": ${nameList([one, ...more])}; write the id`);
    }
    return uuid(one);
  }

  /** The outline's line for this person, when it is left alone and nobody here has the name. */
  #leftOut(name: string): number | null {
    const { projectId } = this.#env;
    const n = this.#people.get(personKey(name));
    if (n === undefined || projectId === null || this.#item(n).action.type !== "skip") return null;
    const { line } = this.#line(n);
    if (this.#notes.some((note) => note.blocking && note.line === line)) return null;
    return this.#contacts(name, { projectId, epicId: null }).length === 0 ? line : null;
  }

  // ---- values ----

  /** The values a line gives, and nothing about those it leaves out. */
  #values(i: number, parent: Node | null): Writing {
    const l = this.#line(i);
    const title = titleOf(l);
    const given: Partial<Record<Field, string | undefined>> = { due: l.due };
    if (l.kind === "question") given.text = title;
    else if (l.kind === "note") given.text = l.body === undefined ? title : `${title}\n${l.body}`;
    else if (l.kind === "entry") Object.assign(given, { type: l.entry?.type, text: title });
    else if (isKnowledgeLine(l)) {
      const body = l.file === undefined ? l.body : this.#document(l, l.file);
      Object.assign(given, { title, summary: l.summary, body });
    } else {
      const { body: description, state, status, job, company } = l;
      Object.assign(given, { title, description, state, status, job, company });
    }
    const fields: PlanFields = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined));
    // Tomorrow is today somewhere.
    if (l.entry && l.entry.date > addDays(today(), 1)) throw invalid("an entry cannot be dated in the future");
    if (l.person !== undefined) {
      const field = l.kind === "question" ? "asked" : "report";
      // A question under a topic sees what the topic sees.
      const isUnderTopic = l.parent !== null && this.#line(l.parent).kind === "topic";
      const from = l.kind === "question" && isUnderTopic ? this.#epicOf(l.parent as number) : parent;
      try {
        fields[field] = this.#person(l.person, from);
      } catch (error) {
        // Their own line is left out, as they were deleted: so is their name.
        const line = error instanceof ActaError ? this.#leftOut(l.person) : null;
        if (line === null) throw error;
        this.#note(i, `${field} not written: the contact of line ${line} is left out`);
      }
    }
    return { fields, ...(l.entry && { date: l.entry.date }) };
  }

  /** The body of a document read from the repository. */
  #document({ line, secretsChecked: checked = false }: OutlineLine, file: string): string {
    const shown = shownText(file, 60);
    let body: Body;
    try {
      body = this.#env.read(file);
    } catch (error) {
      throw error instanceof ActaError ? invalid(`${shown}: ${error.message}`) : error;
    }
    const { text, secrets } = body;
    if (checked || secrets.length > 0) {
      this.#reads.push({ line, file: body.path, shown, hash: fieldHash(text), secrets, checked });
    }
    if (secrets.length > 0 && !checked) throw invalid(`${shown} ${clip(lineList(secrets), 60)} ${lookLike(secrets)}`);
    return text;
  }

  // ---- the plan as a whole ----

  /**
   * Two lines that both bind or rewrite one record would undo each other's
   * key; only `= X-n` and `= [key]` may name one again.
   */
  #checkNamedTwice(): void {
    const seen = new Map<string, number>();
    this.#items.forEach(({ kind, key, action }, i) => {
      if (!("id" in action) || key === null) return;
      const name = nameOf(kind, action.id);
      const first = seen.get(name);
      seen.set(name, i);
      if (first === undefined) return;
      // Contacts merged in Acta: two keys of one person, both bound.
      const adopts = action.type === "adopt" || this.#item(first).action.type === "adopt";
      if (kind === "contact" && !adopts) return;
      this.#note(i, `${name} is line ${this.#line(first).line}'s already; keep one of the two`, true);
    });
  }

  /** A memory that one line rewrites and another supersedes would end both. */
  #checkSuperseded(): void {
    const by = new Map<number, number>();
    for (const { action, line } of this.#items) {
      if ("write" in action) for (const id of action.write.supersedes ?? []) by.set(id, line);
    }
    this.#items.forEach(({ action }, i) => {
      if (action.type !== "update" || !isKnowledgeLine(this.#line(i))) return;
      const other = by.get(action.id);
      if (other !== undefined) {
        this.#note(i, `${kb(action.id)} is superseded by line ${other}; drop one of the two`, true);
      }
    });
  }

  /**
   * The memory checks of `kb_write` (ADR 0015) on every knowledge line that
   * writes text: against the store, then against the lines above it.
   */
  #checkKnowledge(): void {
    const seen: { i: number; path: Node[]; kind: KbKind; body: string; profile: Profile }[] = [];
    this.#lines.forEach((l, i) => {
      if (!isKnowledgeLine(l)) return;
      const kind = l.kind as KbKind;
      const item = this.#item(i);
      const { action } = item;
      if (!("write" in action) && !(action.type === "unchanged" && l.supersedes)) return;
      const id = "id" in action ? action.id : null;
      const old = id === null ? null : liveFacts(this.#store, kind, id);
      const fields = "write" in action ? action.write.fields : {};
      const value = (field: Field) => {
        const written = fields[field];
        return typeof written === "string" ? written : (old?.values[field] ?? "");
      };
      const text: MemoryText = { title: value("title"), summary: value("summary"), body: value("body") };
      let olds: number[];
      try {
        olds = this.#supersededBy(l, id);
        if (id !== null && olds[0] !== undefined && old?.locked) throw this.#cannotSupersede(id, olds[0]);
      } catch (error) {
        if (!(error instanceof ActaError)) throw error;
        this.#note(i, error.message, true);
        return;
      }
      if (id !== null && Object.keys(fields).length === 0 && olds.length === 0) return;

      const mine = { i, path: this.#path(i, old?.parent), kind, body: text.body, profile: profile(text) };
      const { same, found } = this.#compared(mine, text, id, olds, seen);
      seen.push(mine);
      if (same !== null) {
        this.#note(i, `the same text as ${same}; drop it`, true);
        return;
      }
      const [first] = found;
      if (first && !l.keep) {
        const or = typeof first.with === "number" ? ` or "· supersedes ${kb(first.with)}"` : "";
        const list = found.slice(0, 2).map((f) => f.text);
        this.#note(i, `possible ${list.join(" and ")}; add "· keep"${or}`, true);
        return;
      }
      if (id !== null && action.type === "unchanged") {
        item.action = { type: "update", id, write: { fields: {} }, before: {} };
      }
      if ("write" in item.action) {
        item.action.write.keep = found.map((f) => ({ with: f.with, kind: f.kind }));
        item.action.write.supersedes = olds;
      }
    });
  }

  #cannotSupersede(id: number, first: number): ActaError {
    const { state, supersededBy } = knowledge(this.#store, id);
    const how = supersededBy === null ? `is ${state}` : `was superseded by ${kb(supersededBy)}`;
    return invalid(`${kb(id)} ${how} in Acta, so it cannot supersede ${kb(first)}; drop "· supersedes"`);
  }

  /** What says the same as a knowledge line, or stands in its way, the store's first. */
  #compared(
    mine: { path: Node[]; kind: KbKind; body: string; profile: Profile },
    text: MemoryText,
    id: number | null,
    olds: readonly number[],
    seen: readonly { i: number; path: Node[]; kind: KbKind; body: string; profile: Profile }[],
  ): { same: string | null; found: Found[] } {
    const { projectId } = this.#env;
    const found: Found[] = [];
    let same: string | null = null;
    if (projectId !== null && mine.kind === "document") {
      const other = documentWithBody(this.#store, projectId, text.body, id);
      if (other !== null && !olds.includes(other)) same = kb(other);
    } else if (projectId !== null) {
      const fence = new Fence();
      // The nearest owner that exists. When it is not the memory's own, what
      // hangs under it is out of scope.
      const owner = mine.path.findLast((node): node is Owner => !isLine(node)) as Owner;
      const isOwn = mine.path.at(-1) === owner;
      for (const { candidate, verdict } of check(this.#store, owner, text, id ?? undefined)) {
        // Rewritten by this outline: its new text counts.
        const isRewritten = this.#items.some(
          ({ kind, action }) => kind === "memory" && action.type === "update" && action.id === candidate.id,
        );
        const isAbove = mine.path.some((node) => sameNode(node, candidate.owner));
        if (olds.includes(candidate.id) || isRewritten || !(isOwn || isAbove)) continue;
        if (verdict === "same") {
          same = kb(candidate.id);
          break;
        }
        const kind = pairKindOf(verdict);
        if (!kind) continue;
        const title = `${fence.open}${shownText(candidate.title, 40)}${fence.close}`;
        found.push({ text: `${IN_THE_WAY[verdict]} ${kb(candidate.id)} ${title}`, with: candidate.id, kind });
      }
    }
    for (const other of seen) {
      if (other.kind !== mine.kind || !inScope(mine.path, other.path)) continue;
      const name = `line ${this.#line(other.i).line}`;
      const isSameDocument = mine.kind === "document" && other.body === mine.body;
      const verdict = mine.kind === "document" ? null : compareText(mine.profile, other.profile).verdict;
      if (isSameDocument || verdict === "same") same ??= name;
      const kind = verdict && pairKindOf(verdict);
      if (kind && verdict !== "same") {
        found.push({ text: `${IN_THE_WAY[verdict]} ${name}`, with: { line: other.i }, kind });
      }
    }
    return { same, found };
  }

  /** The live entries a line supersedes. Those it superseded before are settled. */
  #supersededBy(l: OutlineLine, me: number | null): number[] {
    const taken = new Set(
      this.#items.flatMap(({ action }) => ("write" in action ? (action.write.supersedes ?? []) : [])),
    );
    return (l.supersedes ?? []).filter((id) => {
      const found = ifThere(() => knowledge(this.#store, id));
      if (found?.projectId !== this.#env.projectId) throw invalid(`no ${kb(id)} in this project to supersede`);
      if (found.state !== "live") {
        if (me !== null && found.supersededBy === me) return false;
        throw invalid(`${kb(id)} is already ${found.state}`);
      }
      if (id === me) throw invalid(`${kb(id)} is this line's own entry`);
      if (taken.has(id)) throw invalid(`${kb(id)} is superseded by another line already`);
      return true;
    });
  }

  /** The records of the project by kind and title, the oldest of each. */
  #titled(): Map<string, number> {
    const rows = this.#store.all<{ kind: ImportKind; id: number; title: string }>(
      `SELECT 'epic' AS kind, id, title FROM epics WHERE project_id = :p AND deleted_at IS NULL
       UNION ALL SELECT 'topic', id, title FROM topics WHERE project_id = :p AND deleted_at IS NULL
       UNION ALL SELECT 'question', id, text FROM questions WHERE project_id = :p AND deleted_at IS NULL
       UNION ALL SELECT kind, id, title FROM kb_entries
                 WHERE project_id = :p AND deleted_at IS NULL AND state = 'live'
       ORDER BY id DESC`.replaceAll(":p", String(Number(this.#env.projectId))),
    );
    return new Map(rows.map(({ kind, id, title }) => [`${kind} ${normal(title)}`, id]));
  }

  /** A new record titled as one that exists: the agent may mean that one. */
  #nameSameTitles(): void {
    const news = this.#lines.flatMap((l, i) =>
      ["epic", "topic", "question"].includes(l.kind) && this.#item(i).action.type === "create" ? [{ l, i }] : [],
    );
    if (this.#env.projectId === null || news.length === 0) return;
    const there = this.#titled();
    for (const { l, i } of news) {
      const id = there.get(`${l.kind} ${normal(titleOf(l))}`);
      if (id === undefined) continue;
      const name = nameOf(l.kind, id);
      const held = this.#keyOf(l.kind, id);
      if (held && (!held.derived || l.key === null)) {
        this.#note(i, `title matches ${name}, imported under another key; kept as a new ${l.kind}`);
        continue;
      }
      const key = l.key === null ? "key" : defuse(clip(l.key, 24));
      const [had, to] = held ? ["imported without a key", "give it this key"] : ["which has no key", "adopt it"];
      this.#note(
        i,
        `title matches ${name}, ${had}; add "${l.kind} = ${name} [${key}]" to ${to}, or keep as is for a new ${l.kind}`,
      );
    }
  }

  /** Each line whose record was deleted for good, and the record that has its title now. */
  #nameDeleted(): void {
    const { projectId } = this.#env;
    if (projectId === null || this.#purged.size === 0) return;
    const there = this.#titled();
    for (const i of [...this.#purged].sort((a, b) => a - b)) {
      const l = this.#line(i);
      const word = wordOf(l.kind);
      const title = titleOf(l);
      const id =
        title === ""
          ? undefined
          : l.kind === "contact"
            ? this.#contacts(title, { projectId, epicId: null })[0]
            : there.get(`${l.kind} ${normal(title)}`);
      const what = l.kind === "contact" ? "name" : l.kind === "question" ? "text" : "title";
      const name = id === undefined ? "" : nameOf(l.kind, id);
      const other = name && `. ${name} has the same ${what}: write "${word} = ${name}" to use it`;
      this.#note(i, `this ${word} was deleted for good; left out${this.#withUnder(i)}${other}`);
    }
  }

  /**
   * A `file:` key is a reference to that file (ADR 0015, 5): its blob at
   * `HEAD` is kept, so that a change flags the memory.
   */
  #attachFiles(): void {
    const { projectId, folderId, checkout, blobs } = this.#env;
    if (projectId !== null && folderId === null) return;
    this.#lines.forEach((l, i) => {
      const { action } = this.#item(i);
      const file = isKnowledgeLine(l) ? fileOfKey(l.key) : undefined;
      if (file === undefined || !("write" in action)) return;
      if (file !== null && fs.statSync(path.join(checkout, file), { throwIfNoEntry: false })?.isFile()) {
        action.write.file = { path: file, blob: blobs.get(file) ?? null };
      } else this.#note(i, "no such file in the repository; written without a reference");
    });
  }
}
