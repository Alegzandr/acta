import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { ActaError } from "../src/core/error.ts";
import { exportFile } from "../src/core/exchange/export.ts";
import type { ExportFile } from "../src/core/exchange/format.ts";
import { KeyFile, MemoryKeyStore } from "../src/core/keys.ts";
import type { Owner } from "../src/core/model.ts";
import { blobId, readBlob } from "../src/core/store/blobs.ts";
import * as records from "../src/core/store/records.ts";
import { Store } from "../src/core/store/store.ts";
import { entries } from "../src/core/store/timeline.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  // Waited for one by one: Windows keeps the files of a thread that has not ended yet.
  for (const action of cleanups.splice(0).reverse()) await action();
});

/** Done after the test, the last given first: what is open in a directory closes before it goes. */
export const later = (action: () => unknown) => void cleanups.push(action);

export function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acta-test-"));
  // Windows keeps the directory of a program that is still ending.
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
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

/** The same for a promise. */
export const refused = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => "no error",
    (error) =>
      refusal(() => {
        throw error;
      }),
  );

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

/** A row as another module, or an import, would write it. */
export function insert(store: Store, table: string, values: Record<string, string | number | null | Buffer>): number {
  const columns = Object.keys(values);
  const marks = columns.map(() => "?").join(", ");
  return store.write(
    () => store.run(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${marks})`, ...Object.values(values)).id,
  );
}

const stamps = { created_by: "human", created_at: 1, updated_at: 1, updated_by: "human" };

export const insertKb = (store: Store, values: Record<string, string | number | null>) =>
  insert(store, "kb_entries", {
    ...{ uuid: randomUUID(), kind: "memory", title: "Key name", summary: "Kept by Alexandre", body: "x", rev: 1 },
    ...stamps,
    ...values,
  });

export const insertTranscript = (store: Store, values: Record<string, string | number | null>) =>
  insert(store, "transcripts", {
    ...{ uuid: randomUUID(), title: "Weekly call", text: "Hello", lines: 1, chars: 5 },
    ...stamps,
    ...values,
  });

export function insertAttachment(store: Store, values: Record<string, string | number | null>): number {
  const hash = randomUUID();
  const blob = insert(store, "attachment_blobs", { hash, size: 1, media_type: "text/plain", created_at: 1 });
  return insert(store, "attachments", {
    ...{ uuid: randomUUID(), blob_id: blob, name: "plan.txt", position: 1 },
    ...stamps,
    ...values,
  });
}

/** The events of one kind in a topic's timeline, oldest first. */
export const events = (store: Store, topicId: number, ...kinds: string[]) =>
  entries(store, topicId, { includeSystem: true }, { limit: 200 })
    .items.toReversed()
    .flatMap(({ event }) => (event && kinds.includes(event.kind) ? [event] : []));

/** The document with the contents of its files, as a backup read back has them. */
export const withContents = (store: Store, file: ExportFile): ExportFile => ({
  ...file,
  blobs: file.blobs.map((b) => ({ ...b, content: readBlob(store, blobId(store, b.hash) as number) })),
});

export const exported = (store: Store, projectId: number | null = null): ExportFile =>
  withContents(store, exportFile(store, projectId));

/** A vault with a key record, as an import wants one: it is never opened, so no time goes to scrypt. */
export function insertVault(store: Store): void {
  const uuid = randomUUID();
  insert(store, "vault", { id: 1, uuid, created_at: 1 });
  insert(store, "vault_keys", {
    uuid: randomUUID(),
    key_id: uuid,
    kind: "password",
    wrap: Buffer.from("wrap"),
    created_at: 1,
  });
}
