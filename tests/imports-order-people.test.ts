/**
 * The same as `imports-order.test.ts`, over contacts, questions and memories:
 * merges, adoption, supersedes, purges that free ids, settled questions, open
 * pairs and the daily maintenance, in random order (fixed seeds). What the
 * test knows is kept by UUID, which no purge gives again. After every step:
 *
 * - every row of the trash can come back by doing what it says, purge aside;
 * - a person, a text or an answer set by hand is as it was set, or names who
 *   that person became;
 * - an undo does what its preview said, and every person it names is the one
 *   named before the import, or who they became; a restore changes no value;
 * - the person's contacts and memories stay unless the person ended them;
 * - no memory is replaced by what is in the trash of an undone import, and
 *   none replaces what replaced it;
 * - the import tables name the records they were written for.
 */
import { expect, test } from "vitest";
import { type Contact, type ImportKind, type RecordRef, recordOfImport, refId } from "../src/core/model.ts";
import { importInTrash, uuidOf } from "../src/core/store/imports.ts";
import { personNamed } from "../src/core/store/imports-people.ts";
import { undoPlan, undoRows } from "../src/core/store/imports-undo.ts";
import { update as updateKb } from "../src/core/store/kb.ts";
import { recheck } from "../src/core/store/kb-pairs.ts";
import { makeLive, merge, replaceWith, retire } from "../src/core/store/kb-states.ts";
import {
  contact,
  contactAny,
  contactUses,
  mergeContacts,
  setReportTo,
  type Unmerge,
  unmergeContacts,
} from "../src/core/store/people.ts";
import { purge, purgePreview } from "../src/core/store/purge.ts";
import { answer, dropQuestion, editQuestion, question, reopenQuestion } from "../src/core/store/questions.ts";
import { createEpic } from "../src/core/store/records.ts";
import { KINDS } from "../src/core/store/trash-rows.ts";
import { MS_PER_DAY } from "../src/core/time.ts";
import { ref } from "./fill-world.ts";
import { isHeld, Play, seedsOr } from "./imports-play.ts";

const NAMES = ["Ann", "Bob", "Cid"] as const;
const WORDS = [
  "harbour opening gates morning",
  "lantern battery replaced yearly",
  "anchor chain length metres",
  "crane operator certificate",
  "fuel barge schedule monday",
  "tide table printed office",
] as const;

const named = (column: string) => `(SELECT uuid FROM contacts c WHERE c.id = x.${column})`;
/** The columns watched, as text; a person and a successor by UUID. */
const WATCHED: Record<string, Record<string, string>> = {
  topics: { title: "title", report: named("report_contact_id"), epic: "epic_id", status: "status" },
  questions: { text: "text", asked: named("asked_contact_id"), status: "status", answer: "answer" },
  kb_entries: {
    ...{ title: "title", summary: "summary", body: "body", state: "state" },
    by: "(SELECT uuid FROM kb_entries k WHERE k.id = x.superseded_by)",
  },
  contacts: { name: "name", job: "job_title" },
};
const TABLES = {
  contacts: "contact",
  topics: "topic",
  questions: "question",
  kb_entries: "kb",
  epics: "epic",
} as const;
type Table = keyof typeof TABLES;

/** A value: `<uuid of its record>.<column>`. */
const cellOf = (uuid: string, column: string) => `${uuid}.${column}`;
const split = (cell: string) => cell.split(".") as [uuid: string, column: string];
/** What an import wrote, or wrote over, in a cell. */
const at = (importId: number, cell: string) => `${importId}/${cell}`;

class People extends Play {
  /** How far the maintenance is ahead of the clock, in days. */
  #ahead = 0;
  /** What the person set; people by UUID. */
  readonly #hand = new Map<string, string>();
  /** What each import wrote over, and what it wrote there. */
  readonly #before = new Map<string, string>();
  readonly #wrote = new Map<string, string>();
  /** Who each merged contact was merged into. */
  readonly #became = new Map<string, string>();
  /** The contacts and memories of the person's that nobody ended. */
  readonly #people = new Set<string>();
  readonly #memories = new Set<string>();
  /** The record each line of the import tables was written for. */
  #lines = new Map<string, string>();
  #merges: (Unmerge & { before: Contact })[] = [];

  constructor(seed: number) {
    super(seed);
    createEpic(this.w.store, { projectId: this.w.project, title: "Mine" }, "human");
  }

  get store() {
    return this.w.store;
  }

  uuid = (record: RecordRef) => uuidOf(this.store, record);

  /** One live row of a table. */
  one = (table: Table, where = "TRUE") =>
    this.pick(this.ids(`SELECT id FROM ${table} WHERE deleted_at IS NULL AND ${where}`));

  /** Who a person is now, through every merge. */
  now(uuid: string): string {
    let who = uuid;
    for (let next = this.#became.get(who); next !== undefined; next = this.#became.get(who)) who = next;
    return who;
  }

  /** Every value, live or not, and the live records. */
  values(): { cells: Map<string, string>; live: Set<string> } {
    const cells = new Map<string, string>();
    const live = new Set<string>();
    for (const [table, columns] of Object.entries(WATCHED)) {
      const select = Object.entries(columns).map(([name, sql]) => `CAST(${sql} AS TEXT) AS "${name}"`);
      for (const { uuid, isLive, ...row } of this.store.all<Record<string, string | null>>(
        `SELECT x.uuid AS uuid, CASE WHEN x.deleted_at IS NULL THEN 'yes' END AS isLive, ${select.join(", ")} FROM ${table} x`,
      )) {
        if (isLive) live.add(uuid as string);
        for (const [column, value] of Object.entries(row)) cells.set(cellOf(uuid as string, column), value ?? "");
      }
    }
    return { cells, live };
  }

  // ---- imports ----

  #person(what: string, names: readonly string[]): string {
    const name = this.pick(names);
    return name !== undefined && this.roll(3) > 0 ? ` · ${what} ${name}` : "";
  }

  #memory(head: string, key: number): string[] {
    const n = this.next();
    const words = this.pick(WORDS);
    const old = this.one("kb_entries", "state = 'live'");
    const how = old !== undefined && this.roll(2) === 0 ? `supersedes K-${old}` : "keep";
    return [
      `${head} "${words} ${n}" · ${how} [m:${key}]`,
      `  summary: S${n}.`,
      `  > ${words} number ${n} zz${n * 7919}.`,
    ];
  }

  #outline(): string {
    const lines: string[] = [];
    const names: string[] = [];
    for (const [n, name] of NAMES.entries()) {
      const how = this.roll(5);
      if (how > 2) continue;
      lines.push(`contact "${name}"${how < 2 ? ` [c:${n}]` : ""}`);
      names.push(name);
    }
    const adopted = this.roll(4) === 0 ? this.one("contacts") : undefined;
    if (adopted !== undefined) lines.push(`contact = C-${adopted} [c:${this.roll(5)}]`);
    let indent = "";
    if (this.roll(4) === 0) {
      lines.push('epic "Epic" [e:1]');
      indent = "  ";
    }
    for (let left = this.roll(2); left >= 0; left--) {
      const n = this.roll(3);
      lines.push(`${indent}topic "Topic ${n}"${this.#person("report", names)}${this.roll(2) === 0 ? "" : ` [t:${n}]`}`);
      if (this.roll(2) === 0) {
        const asked = this.#person("asked", names);
        const text = this.roll(2) === 0 ? "How many?" : `How many ${this.next()}?`;
        lines.push(`${indent}  question "${text}"${asked} [q:${n}]`);
      }
      if (this.roll(5) === 0) lines.push(...this.#memory("memory", 4 + n).map((line) => `${indent}  ${line}`));
    }
    for (let left = this.roll(3); left > 0; left--) lines.push(...this.#memory("memory project", this.roll(4)));
    return lines.join("\n");
  }

  async write(batch?: number): Promise<void> {
    const before = this.values().cells;
    const written = await this.written(() => this.#outline(), batch);
    if (!written) return;
    const { id, outline } = written;
    this.did(batch === undefined ? "import" : "part", `I-${id}:\n${outline}`);
    for (const [cell, value] of this.values().cells) {
      const old = before.get(cell);
      if (old === value) continue;
      // The outline names the one it replaces: that ends it.
      const [uuid, column] = split(cell);
      if (column === "state") this.#memories.delete(uuid);
      const key = at(id, cell);
      if (old !== undefined && !this.#before.has(key)) this.#before.set(key, old);
      this.#wrote.set(key, value);
    }
  }

  undo(): void {
    const { store } = this;
    const id = this.imports().find(({ undoneAt }) => undoneAt === null)?.id;
    if (id === undefined) return;
    const { cells: before, live: wasLive } = this.values();
    const created = this.ids(
      `SELECT record_id AS id FROM import_items
       WHERE import_id = ${id} AND kind = 'contact' AND action = 'created'
         AND record_id IN (SELECT id FROM contacts WHERE deleted_at IS NULL)`,
    );
    // As the person does, without the snapshot.
    const { preview: shown } = undoPlan(store, id);
    this.did("undo", `I-${id}: ${JSON.stringify(shown)}`);
    this.check(undoRows(store, id, shown, "human"), () => "its numbers moved");

    // What it said is what it did.
    const batch = this.w.uuid(id);
    let gone = 0;
    for (const { table } of Object.values(KINDS)) {
      const own = table === "entries" ? "AND kind <> 'system'" : "";
      gone += this.w.count(`SELECT count(*) FROM ${table} WHERE deleted_batch = '${batch}' ${own}`) as number;
    }
    this.check(gone === shown.records, () => `${gone} went`);
    const { cells: after, live } = this.values();
    const stay = created.filter((c) => live.has(this.uuid(ref("contact", c)))).length;
    this.check(stay === shown.contactsKept, () => `${stay} stay`);
    this.check(
      [...live].every((uuid) => wasLive.has(uuid)),
      () => "an undo restored",
    );
    const changed: string[] = [];
    for (const [cell, value] of after) {
      // One on a record that goes too went back first, and counts.
      if (before.get(cell) === value) continue;
      const [uuid, column] = split(cell);
      this.check(wasLive.has(uuid), () => `${cell} moved`);
      if (column === "by") continue;
      const first = this.#before.get(at(id, cell));
      const isBack =
        column === "state"
          ? value === "live"
          : first !== undefined && (column === "report" || column === "asked" ? this.now(first) : first) === value;
      this.check(isBack, () => `${cell} was ${first} before I-${id}, and is ${value}`);
      changed.push(cell);
    }
    this.check(changed.length === shown.values, () => `values: ${changed}`);
    // One written under a topic of the import went with it.
    for (const uuid of this.#memories) if (!live.has(uuid)) this.#memories.delete(uuid);
    // A record that is not here still holds what the import wrote.
    for (const key of this.#wrote.keys()) {
      const [by, cell = ""] = key.split("/");
      if (Number(by) === id && live.has(split(cell)[0])) this.#wrote.delete(key);
    }
  }

  async restoreRow(): Promise<void> {
    const row = this.pick(this.w.rows());
    if (!row) return;
    const name = refId(row.record);
    const { cells: before, live: wasLive } = this.values();
    const { restored, refused } = await this.w.restore(row.record);
    this.log.push(`tried ${name}: ${refused[0]?.why ?? "back"}`);
    this.check(
      refused[0]?.why === "merged" || isHeld(row) === refused.length > 0,
      () => `${name} shows ${JSON.stringify(row.above)}`,
    );
    if (restored.length === 0) return;
    this.did("restore", name);
    const { cells, live } = this.values();
    for (const [cell, value] of cells) {
      const [uuid, column] = split(cell);
      const isSame = before.get(cell) === value || (column === "by" && value === "");
      this.check(isSame || (column === "state" && value === "live" && !wasLive.has(uuid)), () => `${cell} is ${value}`);
    }
    const isTheirs = (table: Table, uuid: string) =>
      this.ids(`SELECT id FROM ${table} WHERE uuid = '${uuid}' AND created_by = 'human'`).length > 0;
    for (const uuid of live) {
      if (wasLive.has(uuid)) continue;
      if (isTheirs("contacts", uuid)) this.#people.add(uuid);
      if (cells.get(cellOf(uuid, "state")) === "live" && isTheirs("kb_entries", uuid)) this.#memories.add(uuid);
    }
  }

  // ---- by hand ----

  /** The memories that ended in this one are the person's doing with it. */
  #endWith(uuid: string): void {
    const { cells } = this.values();
    for (const memory of this.#memories) {
      const seen = new Set<string>();
      for (let one = memory; one && !seen.has(one); one = cells.get(cellOf(one, "by")) ?? "") {
        seen.add(one);
        if (one === uuid) this.#memories.delete(memory);
      }
    }
  }

  delete(): void {
    const table = this.pick(Object.keys(TABLES) as Table[]) as Table;
    const id = this.one(table);
    if (id === undefined) return;
    const record = ref(TABLES[table], id);
    const uuid = this.uuid(record);
    const { live: wasLive } = this.values();
    this.w.trash(record);
    const { cells, live } = this.values();
    for (const gone of wasLive) if (!live.has(gone) && cells.has(cellOf(gone, "by"))) this.#endWith(gone);
    for (const person of this.#people) if (this.now(person) === uuid) this.#people.delete(person);
    this.did("delete", refId(record));
  }

  /** After a purge: what the test knew of what is gone. */
  #forget(): void {
    const { cells } = this.values();
    for (const cell of this.#hand.keys()) if (!cells.has(cell)) this.#hand.delete(cell);
    for (const map of [this.#before, this.#wrote]) {
      for (const key of map.keys()) if (!cells.has(key.slice(key.indexOf("/") + 1))) map.delete(key);
    }
    this.#merges = [];
    // Who a contact became is gone when that one is.
    const ends = new Set([...this.#became.keys()].map((uuid) => this.now(uuid)));
    for (const end of ends) {
      if (cells.has(cellOf(end, "name"))) continue;
      for (const [from, into] of this.#became) if (into === end) this.#became.delete(from);
    }
  }

  purge(): void {
    const which = this.roll(4);
    const row = this.pick(
      this.rows().filter(({ kind }) => which === 0 || (which < 3 ? kind !== "import" : kind === "contact")),
    );
    if (!row) return;
    const goes = purgePreview(this.store, [row]);
    const done = purge(this.store, [row]);
    this.check(
      (goes.chosen.length === 0) === done.skipped.length > 0,
      () => `the preview of ${refId(row)} said ${JSON.stringify(goes)}, the purge ${JSON.stringify(done)}`,
    );
    if (Object.keys(done.counts).length === 0) return;
    this.did("purge", refId(row));
    this.#forget();
  }

  days(): void {
    this.#ahead += 3 + this.roll(20);
    this.did("days", String(this.#ahead));
    this.w.daily(Date.now() + this.#ahead * MS_PER_DAY);
    this.#forget();
  }

  merge(): void {
    const [from, into] = [this.one("contacts"), this.one("contacts")];
    if (from === undefined || into === undefined || from === into) return;
    const before = contact(this.store, into);
    const uses = contactUses(this.store, from).map(({ record }) => record);
    const [a, b] = [from, into].map((id) => this.uuid(ref("contact", id))) as [string, string];
    this.#merges.push({ from, before, uses, trace: mergeContacts(this.store, { from, into }, "human") });
    this.#became.set(a, b);
    this.did("merge", `C-${from} into C-${into}`);
    this.#sameAsWritten();
  }

  /** A person set by hand who is now the one an import wrote there cannot be told from it. */
  #sameAsWritten(): void {
    const { cells } = this.values();
    for (const cell of this.#hand.keys()) {
      if (this.#isAnImports(cell, cells.get(cell) as string)) this.#hand.delete(cell);
    }
  }
  #isAnImports = (cell: string, value: string) =>
    [...this.#wrote].some(([key, wrote]) => key.endsWith(`/${cell}`) && wrote === value);

  /** `Mod+Z` of the last merge. */
  unmerge(): void {
    const merged = this.#merges.pop();
    if (!merged) return;
    try {
      unmergeContacts(this.store, merged, "human");
    } catch {
      // One of the two is in the trash, or the merge is not there any more.
      return;
    }
    const from = this.uuid(ref("contact", merged.from));
    this.#became.delete(from);
    // A record in the trash meanwhile keeps the other: read again.
    const { cells } = this.values();
    for (const [cell, value] of this.#hand) if (value === from) this.#hand.set(cell, cells.get(cell) as string);
    this.did("unmerge", `C-${merged.from} from C-${merged.before.id}`);
    this.#sameAsWritten();
  }

  add(): void {
    const n = this.next();
    if (this.roll(2) === 0) {
      const name = this.roll(2) === 0 ? (NAMES[n % 3] as string) : `Person ${n}`;
      const id = this.w.contactOf(name);
      this.#people.add(this.uuid(ref("contact", id)));
      this.did("person", `C-${id} ${name}`);
      return;
    }
    const words = this.pick(WORDS) as string;
    const id = this.w.memoryOf(words, `${words} by hand.`, this.roll(4) === 0 ? this.one("topics") : undefined);
    recheck(this.store, id, "human");
    this.#memories.add(this.uuid(ref("kb", id)));
    this.did("memory", `K-${id}`);
  }

  endMemory(): void {
    const { store } = this;
    const [a, b] = [this.one("kb_entries", "state = 'live'"), this.one("kb_entries", "state = 'live'")];
    if (a === undefined || b === undefined) return;
    const how = this.roll(5);
    if (how === 0) {
      this.#endWith(this.uuid(ref("kb", a)));
      retire(store, a, "human");
      this.did("retire", `K-${a}`);
    } else if (how === 1) {
      const ended = this.one("kb_entries", "state <> 'live'");
      if (ended === undefined) return;
      makeLive(store, ended, "human");
      this.did("live", `K-${ended}`);
    } else if (a !== b && how < 4) {
      merge(store, a, b, "human");
      this.did("absorb", `K-${b} into K-${a}`);
      const cell = cellOf(this.uuid(ref("kb", a)), "body");
      this.#hand.set(cell, this.values().cells.get(cell) as string);
      this.#sameAsWritten();
    } else if (a !== b) {
      replaceWith(store, a, [b], "human");
      this.did("replace", `K-${b} by K-${a}`);
    }
  }

  settle(): void {
    const { store } = this;
    const id = this.one("questions");
    if (id === undefined) return;
    const how = this.roll(4);
    if (question(store, id).status !== "open") reopenQuestion(store, id, "human");
    else if (how === 0) dropQuestion(store, id, "human");
    else {
      try {
        answer(store, { id, answer: `Answer ${this.next()}`, logDecision: how === 1 }, "human");
      } catch {
        // Refused when it is logged already.
        return;
      }
    }
    this.did("settle", `Q-${id}`);
    const { cells } = this.values();
    for (const column of ["status", "answer"]) {
      const cell = cellOf(this.uuid(ref("question", id)), column);
      this.#hand.set(cell, cells.get(cell) as string);
    }
  }

  /** Names somebody else, or nobody, or rewrites a question or a memory. */
  edit(): void {
    const { store } = this;
    const table = (["topics", "topics", "questions", "kb_entries"] as const)[this.roll(4)] as Table;
    const id = this.one(table, { questions: "status = 'open'", kb_entries: "state = 'live'" }[table as string]);
    if (id === undefined) return;
    const contactId = this.roll(4) === 0 ? null : (this.one("contacts") ?? null);
    const who = contactId === null ? "" : this.uuid(ref("contact", contactId));
    const text = `By hand ${this.next()}`;
    const record = ref(TABLES[table], id);
    const column = table === "topics" ? "report" : table === "kb_entries" ? "body" : this.roll(2) ? "text" : "asked";
    const cell = cellOf(this.uuid(record), column);
    const value = column === "text" || column === "body" ? text : who;
    // Nothing changes, or it could not be told from an import's.
    if (this.values().cells.get(cell) === value || this.#isAnImports(cell, value)) return;
    if (column === "report") setReportTo(store, { record: { kind: "topic", id }, contactId }, "human");
    else if (column === "text") editQuestion(store, { id, text }, "human");
    else if (column === "asked") editQuestion(store, { id, askedTo: contactId }, "human");
    else {
      updateKb(store, id, { edit: { type: "body", text } }, "human");
      recheck(store, id, "human");
    }
    this.did("edit", `${refId(record)} ${column}: ${value || "nobody"}`);
    this.#hand.set(cell, value);
  }

  async step(): Promise<void> {
    const again = this.roll(2) === 0;
    const action = again && this.last === "undo" ? 6 : again && this.last === "restore" ? 11 : this.roll(34);
    if (action < 5) await this.write();
    else if (action === 5) {
      const open = this.imports().find(({ undoneAt }) => undoneAt === null);
      if (open) await this.write(open.id);
    } else if (action < 11) this.undo();
    else if (action < 15) await this.restoreRow();
    else if (action < 17) this.delete();
    else if (action < 20) this.purge();
    else if (action < 23) this.merge();
    else if (action === 23) this.unmerge();
    else if (action < 26) this.add();
    else if (action < 29) this.endMemory();
    else if (action === 29) this.settle();
    else if (action < 33) this.edit();
    else this.days();
  }

  // ---- what must hold ----

  holds(): void {
    this.w.whole();
    const { cells, live } = this.values();
    for (const [cell, set] of this.#hand) {
      const column = split(cell)[1];
      const value = column === "report" || column === "asked" ? this.now(set) : set;
      this.check(cells.get(cell) === value, () => `${cell} was ${value} by hand, and is ${cells.get(cell)}`);
    }
    for (const uuid of this.#people) this.check(live.has(this.now(uuid)), () => `${uuid} is not live`);
    this.#memoriesHold(cells, live);
    this.#tablesHold();
    for (const { id } of this.imports()) {
      if (importInTrash(this.store, id) === "waiting") this.comesBack(ref("import", id));
    }
    const row = this.pick(this.rows());
    if (row && !(row.kind === "contact" && contactAny(this.store, row.id).mergedInto !== null)) this.comesBack(row);
  }

  #memoriesHold(cells: Map<string, string>, live: Set<string>): void {
    const undone = new Set(
      this.store
        .all<{ uuid: string }>(
          `SELECT k.uuid FROM kb_entries k JOIN imports i ON i.uuid = k.deleted_batch WHERE i.undone_at IS NOT NULL`,
        )
        .map(({ uuid }) => uuid),
    );
    const isState = (uuid: string) => cells.get(cellOf(uuid, "state")) === "live";
    for (const cell of cells.keys()) {
      const [uuid, column] = split(cell);
      if (column !== "by") continue;
      const chain = [uuid];
      for (let next = cells.get(cell); next; next = cells.get(cellOf(next, "by"))) {
        const known = next;
        this.check(!chain.includes(known), () => `${chain} replace each other`);
        chain.push(next);
      }
      if (live.has(uuid)) {
        for (const after of chain.slice(1)) {
          if (!undone.has(after)) break;
          this.check(!isState(after), () => `${uuid} was replaced by what an undo took: ${chain}`);
        }
      }
      if (this.#memories.has(uuid)) {
        const isSomewhere = chain.some((one) => live.has(one) && isState(one));
        this.check(isSomewhere, () => `the person's ${uuid} is live nowhere: ${chain}`);
      }
    }
  }

  /** The import tables: each line of them for the record it was written for, or who that became. */
  #tablesHold(): void {
    const { store, w } = this;
    const lines = new Map<string, string>();
    for (const { importId, kind, id } of store.all<{ importId: number; kind: ImportKind; id: number }>(
      `SELECT import_id AS importId, kind, record_id AS id FROM import_items
       UNION SELECT import_id, kind, record_id FROM import_keys`,
    )) {
      const line = `${kind} ${id} of I-${importId}`;
      const uuid =
        id < 0
          ? store.value<string>("SELECT uuid FROM import_merged WHERE id = ?", -id)
          : store.value<string>(`SELECT uuid FROM ${KINDS[recordOfImport(kind, id).kind].table} WHERE id = ?`, id);
      this.check(uuid !== undefined, () => `${line} is gone`);
      const found = uuid as string;
      if (kind === "contact") {
        const now = personNamed(store, found);
        this.check(now !== null && this.uuid(ref("contact", now)) === this.now(found), () => `${line} is C-${now}`);
      }
      const was = this.#lines.get(line) ?? found;
      this.check(was === found, () => `${line} was ${was}, and is ${found}`);
      lines.set(line, found);
    }
    this.#lines = lines;

    const held = w.count(
      "SELECT count(*) FROM import_keys k JOIN imports i ON i.id = k.import_id WHERE i.undone_at IS NOT NULL",
    );
    this.check(held === 0, () => `${held} keys of undone imports`);
    const names = new Map<string, string>();
    for (const { key, base, kind, id } of w.keys()) {
      for (const name of [key, base]) {
        if (name === null) continue;
        const of = names.get(name) ?? `${kind} ${id}`;
        this.check(of === `${kind} ${id}`, () => `${name} is ${of} and ${kind} ${id}`);
        names.set(name, of);
      }
    }
  }

  /** Half a year later only what something live holds is left. */
  atLast(): void {
    for (let month = 0; month < 8; month++) {
      this.#ahead += 32;
      this.w.daily(Date.now() + this.#ahead * MS_PER_DAY);
    }
    this.log.push("half a year");
    const left = this.w.rows().filter(({ named: by, leaves }) => by === 0 && leaves.kind !== "holdsLive");
    this.check(left.length === 0, () => `left: ${JSON.stringify(left)}`);
  }
}

test("any order keeps people and memories", { timeout: 1_800_000 }, async () => {
  const seeds = seedsOr([10, 24, 25, 57, 73, 101, 1359]);
  const done: Record<string, number> = {};
  for (const seed of seeds) {
    const play = new People(seed);
    for (let step = 0; step < 40; step++) {
      await play.step();
      try {
        play.holds();
      } catch (error) {
        play.check(false, () => String(error));
      }
    }
    play.atLast();
    play.w.store.close();
    for (const [action, times] of Object.entries(play.done)) done[action] = (done[action] ?? 0) + times;
  }
  // Every action took place.
  const actions = "import part undo restore delete purge days merge unmerge person memory retire live absorb replace";
  for (const action of `${actions} settle edit`.split(" ")) {
    expect(done[action], JSON.stringify(done)).toBeGreaterThan(0);
  }
});
