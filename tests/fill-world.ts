/** A repository, a home of its own, a store and `fill` on them. Nothing real is read. */
import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import type { Agent } from "../src/core/agent/agent.ts";
import { Desk } from "../src/core/agent/fill/desk.ts";
import { type Session, unboundSession } from "../src/core/agent/session.ts";
import type { RecordRef, TrashRef } from "../src/core/model.ts";
import { addFolder } from "../src/core/store/folders.ts";
import { importItems, importKeys, imports } from "../src/core/store/imports.ts";
import { restoreRows, undoImport, undoPreview } from "../src/core/store/imports-settings.ts";
import type { UndoPreview } from "../src/core/store/imports-undo.ts";
import { create as createKb } from "../src/core/store/kb.ts";
import { createContact } from "../src/core/store/people.ts";
import { purge } from "../src/core/store/purge.ts";
import { createProject, createTopic } from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { moveToTrash } from "../src/core/store/trash.ts";
import { length } from "../src/core/text.ts";
import { openStore, tempDir } from "./helpers.ts";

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
    expect(this.count("SELECT count(*) FROM pragma_foreign_key_check")).toBe(0);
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

  items = (id = this.newest.id) => importItems(this.store, id);
  keys = () => importKeys(this.store, this.project);
  topicOf = (title: string, epicId: number | null = null) =>
    createTopic(this.store, { projectId: this.project, epicId, title }, "human");
  contactOf = (name: string) =>
    createContact(this.store, { name, level: { projectId: this.project, epicId: null } }, "human");
  memoryOf = (title: string, body: string) =>
    createKb(
      this.store,
      { owner: { level: "project", id: this.project }, kind: "memory", title, summary: "By Alexandre.", body },
      "human",
    );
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
