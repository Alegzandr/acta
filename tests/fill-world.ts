/** A repository, a home of its own, a store and `fill` on them. Nothing real is read. */
import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import type { Agent } from "../src/core/agent/agent.ts";
import { Desk } from "../src/core/agent/fill/desk.ts";
import { type Session, unboundSession } from "../src/core/agent/session.ts";
import { LOCAL_SETTINGS } from "../src/core/claude/settings.ts";
import { type Owner, type RecordRef, refId, type TrashItem, type TrashRef } from "../src/core/model.ts";
import { addFolder } from "../src/core/store/folders.ts";
import { importItems, importKeys, importRecord, imports } from "../src/core/store/imports.ts";
import type { RestoredImport } from "../src/core/store/imports-restore.ts";
import { restoreRows, undoImport, undoPreview } from "../src/core/store/imports-settings.ts";
import type { UndoPreview } from "../src/core/store/imports-undo.ts";
import { create as createKb } from "../src/core/store/kb.ts";
import { merge, replaceWith } from "../src/core/store/kb-states.ts";
import { type TrashMaintenance, trashMaintenance } from "../src/core/store/maintenance.ts";
import { createContact } from "../src/core/store/people.ts";
import { purge } from "../src/core/store/purge.ts";
import { createProject, createTopic } from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { moveToTrash, trash } from "../src/core/store/trash.ts";
import { leaves } from "../src/core/store/trash-dates.ts";
import { length } from "../src/core/text.ts";
import { MS_PER_DAY } from "../src/core/time.ts";
import { openStore, tempDir } from "./helpers.ts";

/** What a row of the trash waits for before it can come back: another row, or the undo of an import. */
export const held = (row: TrashItem) => {
  const first = row.above.at(-1);
  if (first) return { first: refId(first) };
  return row.import?.rebound ? { rebound: row.import.rebound } : null;
};

export class World {
  readonly store: Store = openStore();
  readonly home = path.join(fs.realpathSync.native(tempDir()), "home");
  readonly repo = path.join(this.home, "repo");
  readonly desk = new Desk({ home: this.home, configDir: path.join(this.home, ".claude"), managedDir: null });
  readonly session: Session;
  now = 1_000;

  constructor() {
    for (const dir of [".claude", "repo/docs", "repo/.git/refs"]) {
      fs.mkdirSync(path.join(this.home, dir), { recursive: true });
    }
    fs.writeFileSync(path.join(this.repo, ".git", "HEAD"), "ref: refs/heads/main\n");
    this.session = unboundSession("claude", { dir: this.repo, sessionId: "session-1" });
  }

  get agent(): Agent {
    return { store: this.store, session: this.session };
  }

  /** The project the session is in. */
  get project(): number {
    return this.session.projectId as number;
  }

  file(name: string, text: string | Buffer): void {
    const file = path.join(this.repo, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }

  async call(args: { outline?: string; confirm?: string; batch?: string }) {
    const filled = await this.desk.call(this.agent, args, this.now);
    const most = args.confirm !== undefined && !filled.isRefused ? 320 : 1_200;
    expect(length(filled.text), filled.text).toBeLessThanOrEqual(most);
    return filled;
  }

  /** The text of a dry run, or of its refusal. */
  dry = async (outline: string, batch?: string) => (await this.call({ outline, ...(batch && { batch }) })).text;

  async code(outline: string, batch?: string): Promise<string> {
    const { code, text } = await this.call({ outline, ...(batch && { batch }) });
    if (code === null) throw new Error(text);
    return code;
  }

  async write(code: string): Promise<string> {
    const { text, isRefused } = await this.call({ confirm: code });
    if (isRefused) throw new Error(text);
    return text;
  }

  /** The refusal of a write. */
  async stale(confirm: string) {
    const filled = await this.call({ confirm });
    expect(filled.isRefused, filled.text).toBe(true);
    return filled;
  }

  /** Dry run and write, as another part of `batch` when given. The session is in the project from then on. */
  async fill(outline: string, batch?: string): Promise<string> {
    const text = await this.write(await this.code(outline, batch));
    this.session.projectId ??= this.newest.projectId;
    return text;
  }

  /** The same, for the import it wrote. */
  async import(outline: string, batch?: number): Promise<number> {
    await this.fill(outline, batch === undefined ? undefined : `I-${batch}`);
    return this.newest.id;
  }

  preview = (id: number) => undoPreview(this.store, id);

  /** Undoes as the person who read the numbers just now, and returns them. */
  async undo(id: number): Promise<UndoPreview> {
    const expected = await this.preview(id);
    expect(expected.blocked).toBeNull();
    expect(await undoImport(this.store, { id, expected }, "human")).toEqual({ undone: true, settingsLeft: false });
    this.whole();
    return expected;
  }

  restore = (...records: TrashRef[]) => restoreRows(this.store, records, "human");

  trash = (...records: RecordRef[]) => {
    for (const record of records) moveToTrash(this.store, record, "human");
  };

  /** Deletes records, then empties them from the trash. */
  purge(...records: RecordRef[]): void {
    this.trash(...records);
    purge(this.store, records);
  }

  count = (sql: string) => this.store.value<number>(sql);
  sql = (text: string) => this.store.write(() => this.store.run(text));
  /** The delete that a record is part of; null when it is live. */
  batchOf = (table: string, id: number) =>
    this.store.value<string | null>(`SELECT deleted_batch FROM ${table} WHERE id = ?`, id);

  get newest() {
    const [first] = imports(this.store, null);
    if (!first) throw new Error("no import");
    return first;
  }

  /** The settings file that Acta writes for Claude Code in the repository. */
  readonly settings = path.join(this.repo, LOCAL_SETTINGS);
  uuid = (id: number) => importRecord(this.store, id).uuid;
  undoneAt = (id: number) => importRecord(this.store, id).undoneAt as number;

  // ---- the trash ----

  rows = () => trash(this.store, { limit: 200 }).items;

  row(record: TrashRef): TrashItem {
    const found = this.rows().find((item) => refId(item.record) === refId(record));
    if (!found) throw new Error(`${refId(record)} has no row`);
    return found;
  }

  /** Restores an import that its row offers to restore. */
  async back(id: number): Promise<RestoredImport> {
    const record: TrashRef = { kind: "import", id };
    expect(held(this.row(record))).toBeNull();
    const done = await this.restore(record);
    expect(done).toMatchObject({ restored: [record], refused: [] });
    this.whole();
    return done.imports[0] as RestoredImport;
  }

  /** Why an import does not come back: its row says it before a click, and the click says the same. */
  async heldBack(id: number) {
    const shown = held(this.row({ kind: "import", id }));
    const done = await this.restore({ kind: "import", id });
    expect(done).toMatchObject({ restored: [], imports: [] });
    expect(importRecord(this.store, id).undoneAt).not.toBeNull();
    return { shown, why: done.refused[0]?.why };
  }

  /** No reference is broken. */
  whole = () => expect(this.count("SELECT count(*) FROM pragma_foreign_key_check")).toBe(0);

  leaves = (record: TrashRef, now: number) => leaves(this.store, record, now);

  /** The maintenance of `now`, with one the day before. */
  daily(now: number): TrashMaintenance {
    this.store.write(() =>
      this.store.run(
        "INSERT INTO meta (key, value) VALUES ('trash_maintenance_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        String(now - MS_PER_DAY),
      ),
    );
    const done = trashMaintenance(this.store, now);
    expect(done.failed).toEqual([]);
    this.whole();
    return done;
  }

  items = (id = this.newest.id) => importItems(this.store, id);
  keys = () => importKeys(this.store, this.project);
  topicOf = (title: string, epicId: number | null = null) =>
    createTopic(this.store, { projectId: this.project, epicId, title }, "human");
  contactOf = (name: string) =>
    createContact(this.store, { name, level: { projectId: this.project, epicId: null } }, "human");
  /** Of the project, or of a topic. */
  memoryOf(title: string, body: string, topicId?: number): number {
    const owner: Owner =
      topicId === undefined ? { level: "project", id: this.project } : { level: "topic", id: topicId };
    return createKb(this.store, { owner, kind: "memory", title, summary: "By Alexandre.", body }, "human");
  }
  topic = (title: string, projectId = this.project) =>
    createTopic(this.store, { projectId, title, status: "active" }, "human");
}

/** One with a project of the person's, not linked to its folder. */
export function ownWorld(): World {
  const w = new World();
  w.session.projectId = createProject(w.store, { title: "Harbour" }, "human");
  return w;
}

/** One whose folder is linked to a project. */
export function linkedWorld(): World {
  const w = new World();
  const id = createProject(w.store, { title: "Harbour" }, "human");
  addFolder(w.store, { owner: { level: "project", id }, path: w.repo }, "human");
  w.session.projectId = id;
  return w;
}

/** Every kind of record, with keys and without. */
export const FIRST = `project "Harbour" · link
  > A tool for the harbour office.
contact "Marie Dubois" · Head of legal, Acme [csv:12]
epic "Storage" · due 2027-01-15 [notes:storage]
  > Encrypted local storage.
  topic "Encrypted database" · active · report Marie Dubois [todo:TODO.md:4]
    > Choose the cipher.
    state: Works on Windows. Next: WAL test.
    question "May backups leave the EU?" · asked Marie Dubois · due 2027-01-10
    entry decision 2026-10-02: Raw 32-byte key (from notes.md, Alexandre)
  topic "Snapshots" [gh#14]
  doc "Storage requirements" · file docs/storage.md
    summary: What storage must guarantee.
topic "Release checklist" · draft
note "Ask Alexandre about the logo" [notes.md:3]
memory project "Clippy runs with -D warnings" [file:CONTRIBUTING.md]
  summary: CI fails on any clippy warning.
  > The CI job runs cargo clippy with -D warnings.
`;

export function firstFiles(w: World): void {
  w.file("docs/storage.md", "# Storage\n\nEncrypted at rest.\n");
  w.file("CONTRIBUTING.md", "Run clippy.\n");
}

/** One filled with `FIRST`. */
export async function firstWorld(): Promise<World> {
  const w = new World();
  firstFiles(w);
  await w.fill(FIRST);
  return w;
}

export const memory = (title: string, body: string) => `memory "${title}"\n  summary: ${body}\n  > ${body}`;

/** The same without files. */
export const SMALL = `project "Harbour" · link
contact "Marie Dubois" · Head of legal, Acme [csv:12]
epic "Storage" · due 2027-01-15 [notes:storage]
  topic "Encrypted database" · active · report Marie Dubois [todo:4]
    question "May backups leave the EU?" · asked Marie Dubois
    entry decision 2026-10-02: Raw 32-byte key (Alexandre)
topic "Release checklist" · draft
note "Ask Alexandre about the logo" [notes:3]
memory project "Clippy runs with -D warnings" [notes:4]
  summary: CI fails on any clippy warning.
  > The CI job runs cargo clippy with -D warnings.
`;

/** One whose project was made from the folder by its first import, `SMALL`. */
export async function filledWorld(): Promise<World> {
  const w = new World();
  await w.fill(SMALL);
  return w;
}

export const RULE = `memory project "Clippy runs with -D warnings" [m:1]
  summary: CI fails on any clippy warning.
  > The CI job runs cargo clippy with -D warnings.
`;
export const NEWER = `memory project "The harbour opens at six" · supersedes K-1 [m:2]
  summary: Boats enter from six.
  > The gates open at six every day.
`;

/** The person's memories K-1 (merged) and K-2 (replaced) end in K-3 of the import. */
export async function endedInAnImport(): Promise<World> {
  const w = ownWorld();
  const tide = "Boats over ten metres wait for the tide at the outer wall.";
  const one = w.memoryOf("Large boats wait for the tide", tide);
  const two = w.memoryOf("Gates", "The gates open at seven.");
  await w.fill(NEWER.replace(" · supersedes K-1", ""));
  merge(w.store, 3, one, "human");
  replaceWith(w.store, 3, [two], "human");
  return w;
}

export const ref = <K extends TrashRef["kind"]>(kind: K, id: number) => ({ kind, id }) as TrashRef & { kind: K };
