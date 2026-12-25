/** The page's queries, answered as text, in a thread or without it. */
import path from "node:path";
import { Worker } from "node:worker_threads";
import { build } from "esbuild";
import { expect, onTestFinished, test, vi } from "vitest";
import { type Answer, answer, isText } from "../src/core/answer.ts";
import { KeyFile } from "../src/core/keys.ts";
import { userStore } from "../src/core/open.ts";
import * as records from "../src/core/store/records.ts";
import { Store } from "../src/core/store/store.ts";
import { createEntry } from "../src/core/store/vault.ts";
import { putBack } from "../src/core/store/vault-states.ts";
import { Reader } from "../src/main/reader.ts";
import { levels, openStore, tempDir } from "./helpers.ts";

const never = () => expect.unreachable();
const said = (one: Answer | null) => JSON.parse(one?.text ?? "null");

test("an answer asked again with its tag is null until it changes", () => {
  const store = openStore();
  const { project } = levels(store);
  const ask = (tag?: string) => answer(store, { name: "records.trees", args: null, tag }, never);
  const first = ask();
  expect(said(first).ok).toEqual(JSON.parse(JSON.stringify(records.trees(store))));
  expect(ask(first?.tag)).toBeNull();
  records.createTopic(store, { projectId: project, title: "One more" }, "human");
  expect(ask(first?.tag)?.tag).not.toBe(first?.tag);
});

test("a refusal is an answer; what is not one is reported, without its words", () => {
  const store = openStore();
  const failed = vi.fn();
  const refused = answer(store, { name: "folders.folder", args: { id: 99 } }, failed);
  expect(said(refused).error.code).toBe("not_found");
  expect(failed).not.toHaveBeenCalled();
  expect(said(answer(store, { name: "folders.folder", args: null }, failed)).error.code).toBe("internal");
  expect(failed).toHaveBeenCalledOnce();
});

test("files and commands do not go as text", () => {
  expect(isText("records.trees")).toBe(true);
  expect(isText("files.content")).toBe(false);
  expect(isText("folders.add")).toBe(false);
  expect(isText("toString" as "records.trees")).toBe(false);
});

/** The thread as the app builds it, on a store of its own that this process also has open. */
async function withThread() {
  const home = tempDir();
  for (const name of ["HOME", "LOCALAPPDATA", "XDG_DATA_HOME"]) vi.stubEnv(name, home);
  vi.stubEnv("ACTA_DEV_KEY_FILE", "1");
  const { dir } = userStore({ released: false });
  const store = Store.open({ dir, keys: [new KeyFile(dir)] });
  onTestFinished(() => store.close());
  const thread = path.join(tempDir(), "reader.cjs");
  await build({
    ...{ entryPoints: ["src/main/reader-thread.ts"], outfile: thread, bundle: true, platform: "node" },
    ...{ external: ["electron"], loader: { ".sql": "text" }, logLevel: "error" },
  });
  const reader = new Reader(store);
  onTestFinished(() => reader.dispose());
  return { store, reader, start: () => reader.start(thread, { released: false, nativeDir: process.cwd() }) };
}
const now = vi.spyOn(Reader.prototype, "now");
const threaded = (reader: Reader) =>
  vi.waitFor(async () => {
    now.mockClear();
    await reader.answer("records.trees", null);
    expect(now).not.toHaveBeenCalled();
  }, 10_000);

test("the thread reads what this process writes, and its connection closes", async () => {
  const { store, reader, start } = await withThread();
  start();
  // Until it is ready, answers come from here.
  expect(said(await reader.answer("records.trees", null)).ok).toEqual([]);
  await threaded(reader);
  levels(store);
  const found = await reader.answer("records.trees", null);
  expect(found).toEqual(reader.now("records.trees", null));
  expect(await reader.answer("records.trees", null, found?.tag)).toBeNull();
  expect(said(await reader.answer("folders.folder", { id: 99 })).error.code).toBe("not_found");
  now.mockClear();
  // What it was asked as it ends is still answered.
  const late = reader.answer("records.trees", null);
  reader.dispose();
  expect(await late).toEqual(found);
  expect(await reader.answer("records.trees", null)).toEqual(found);
  expect(now).toHaveBeenCalled();
});

test("what a query keeps for a command stays in this process", async () => {
  const { store, reader, start } = await withThread();
  start();
  await threaded(reader);
  const { project } = levels(store);
  store.write(() => store.run("INSERT INTO vault (id, uuid, created_at) VALUES (1, 'v', 1)"));
  const id = createEntry(store, { level: { projectId: project, epicId: null }, title: "Mail", kind: "login" }, "human");
  const state = async () => said(await reader.answer("vault.stateOf", { id })).ok as string;
  const before = await state();
  store.write(() => store.run("UPDATE vault_entries SET title = 'Renamed' WHERE id = ?", id));
  const after = await state();
  expect(after).not.toBe(before);
  putBack(store, { id, state: before }, "human");
  expect(await state()).toBe(before);
});

test("without the thread, answers come from here", async () => {
  const { reader } = await withThread();
  reader.start(path.join(tempDir(), "missing.cjs"), { released: false, nativeDir: null });
  await new Promise((done) => setTimeout(done, 300));
  expect(said(await reader.answer("records.trees", null)).ok).toEqual([]);
});

test("a thread that dies leaves no question without an answer", async () => {
  const { reader, start } = await withThread();
  let worker: Worker | undefined;
  const posted = vi.spyOn(Worker.prototype, "postMessage").mockImplementation(function (this: Worker) {
    worker = this;
  });
  start();
  // Asked of the thread, which ends without a word.
  let asked: ReturnType<Reader["answer"]> = null;
  await vi.waitFor(() => {
    asked = reader.answer("records.trees", null);
    expect(worker).toBeDefined();
  }, 10_000);
  posted.mockRestore();
  await worker?.terminate();
  expect(said(await asked).ok).toEqual([]);
  expect(said(await reader.answer("records.trees", null)).ok).toEqual([]);
});
