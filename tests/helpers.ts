import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { ActaError } from "../src/core/error.ts";
import { KeyFile, MemoryKeyStore } from "../src/core/keys.ts";
import type { Owner } from "../src/core/model.ts";
import * as records from "../src/core/store/records.ts";
import { Store } from "../src/core/store/store.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const action of cleanups.splice(0).reverse()) action();
});

export function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acta-test-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function openStore(dir = tempDir(), keys = new MemoryKeyStore(), legacyDir?: string): Store {
  const legacy = legacyDir ? { dir: legacyDir, keys: [new KeyFile(legacyDir)] } : undefined;
  const store = Store.open({ dir, keys: [keys], ...(legacy && { legacy }) });
  cleanups.push(() => store.close());
  return store;
}

/** A writable copy of the database made by the Rust app 0.7.0. */
export function legacyFixture(): string {
  const dir = path.join(tempDir(), "data");
  fs.cpSync(path.join(import.meta.dirname, "fixtures", "acta-0.7.0"), dir, { recursive: true });
  return dir;
}

/** The message a refusal carries, or "no error". */
export function refusal(action: () => unknown): string {
  try {
    action();
    return "no error";
  } catch (error) {
    return error instanceof ActaError ? `${error.code}: ${error.message}` : `unexpected: ${error}`;
  }
}

/** Puts a record in the trash as far as reading goes. */
export function trash(store: Store, table: string, id: number): void {
  store.write(() => store.run(`UPDATE ${table} SET deleted_at = 1, deleted_by = 'human' WHERE id = ?`, id));
}

export function untrash(store: Store, table: string, id: number): void {
  store.write(() => store.run(`UPDATE ${table} SET deleted_at = NULL, deleted_by = NULL WHERE id = ?`, id));
}

/** A project, an epic with a topic in it, and a topic outside any epic. */
export function levels(store: Store) {
  const project = records.createProject(store, { title: "Acta" }, "human");
  const epic = records.createEpic(store, { projectId: project, title: "Terminal" }, "human");
  const topic = records.createTopic(store, { projectId: project, epicId: epic, title: "Embed the terminal" }, "human");
  const loose = records.createTopic(store, { projectId: project, title: "Loose" }, "human");
  return {
    ...{ project, epic, topic, loose },
    onProject: { level: "project", id: project } as Owner,
    onEpic: { level: "epic", id: epic } as Owner,
    onTopic: { level: "topic", id: topic } as Owner,
    onLoose: { level: "topic", id: loose } as Owner,
  };
}
