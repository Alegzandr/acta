import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Author } from "../src/core/model.ts";
import * as attachments from "../src/core/store/attachments.ts";
import { MAX_FILE_BYTES } from "../src/core/store/blobs.ts";
import { addNote } from "../src/core/store/notes.ts";
import type { Store } from "../src/core/store/store.ts";
import { moveToTrash, restore } from "../src/core/store/trash.ts";
import { nameBudget, safeFileName, versionFileName } from "../src/main/copy-name.ts";
import { holders } from "../src/main/holders.ts";
import { OpenCopies, ownerLabel } from "../src/main/open-copies.ts";
import { documentFileName, documentFileText, writeReplacing } from "../src/main/save-as.ts";
import { levels, openStore, tempDir } from "./helpers.ts";

const H = "human";

let store: Store;
let note: number;
let root: string;
let held: number | null;
vi.mock("../src/core/store/attachments.ts", { spy: true });
beforeEach(() => {
  store = openStore();
  note = addNote(store, { projectId: levels(store).project, text: "\nAgenda from Alexandre\nMore" }, H);
  root = path.join(tempDir(), "open");
  held = null;
});

const start = () => new OpenCopies({ store, root, holders: async () => held, language: () => "en" });
function attach(name: string, text: string, by: Author = H): number {
  const { hash } = attachments.stage(store, Buffer.from(text));
  return attachments.attach(store, { owner: { kind: "note", id: note }, name, hash }, by).id;
}
const text = (id: number) => attachments.content(store, { id }).toString();
const versions = (id: number) => attachments.versions(store, id).length;
const rows = () => attachments.openCopies(store);
/** Each save is later than the last, however fast the test runs. */
let clock = Date.now() / 1000 + 10;
function save(file: string, content: string | Buffer): void {
  fs.chmodSync(file, 0o600);
  fs.writeFileSync(file, content);
  fs.utimesSync(file, clock, clock++);
}
const twice = async (copies: OpenCopies) => [...(await copies.poll()), ...(await copies.poll())];
const only = (copies: OpenCopies) => copies.list[0]?.key as number;

describe("a file opened in another app", () => {
  it("is a private copy, recorded, and each save becomes a version", async () => {
    const id = attach("agenda.txt", "draft by Alexandre");
    const copies = start();
    const file = copies.open(id, null);
    const folder = path.dirname(file);
    expect(path.basename(file)).toBe("agenda.txt");
    expect(path.dirname(folder)).toBe(root);
    expect(path.basename(folder)).toMatch(/^[0-9a-f]{32}$/);
    expect(rows()).toMatchObject([{ dir: path.basename(folder), attachmentId: id, versionId: null, readOnly: false }]);
    expect(fs.readFileSync(file, "utf8")).toBe("draft by Alexandre");
    if (process.platform !== "win32") {
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      expect(fs.statSync(folder).mode & 0o777).toBe(0o700);
    }
    expect(copies.open(id, null)).toBe(file);
    expect(copies.list).toHaveLength(1);

    expect(await twice(copies)).toEqual([]);
    save(file, "final agenda");
    expect(await twice(copies)).toEqual([{ kind: "saved", key: only(copies), to: "Agenda from Alexandre" }]);
    expect(text(id)).toBe("final agenda");
    expect(versions(id)).toBe(1);
    expect(await twice(copies)).toEqual([]);

    save(file, "final agenda, v3");
    expect(await copies.finish(only(copies))).toEqual({ done: true, saved: true });
    expect(text(id)).toBe("final agenda, v3");
    expect([fs.existsSync(folder), rows(), copies.list]).toEqual([false, [], []]);
  });

  it("is saved back once it stops changing", async () => {
    const id = attach("log.txt", "start");
    const copies = start();
    const file = copies.open(id, null);
    save(file, "first half");
    expect(await copies.poll()).toEqual([]);
    save(file, "first half, then the second");
    expect(await copies.poll()).toEqual([]);
    expect(text(id)).toBe("start");
    expect(await copies.poll()).toHaveLength(1);
    expect([text(id), versions(id)]).toEqual(["first half, then the second", 1]);
  });

  it("is only for reading when it is an old version or an agent's", async () => {
    const id = attach("notes.txt", "first");
    attachments.replaceContent(store, { id, hash: attachments.stage(store, Buffer.from("second")).hash }, H);
    const versionId = attachments.versions(store, id)[0]?.id as number;
    const copies = start();
    const file = copies.open(id, versionId);
    expect(fs.readFileSync(file, "utf8")).toBe("first");
    expect(fs.statSync(file).mode & 0o222).toBe(0);
    expect(rows()[0]?.readOnly).toBe(true);
    if (process.platform === "win32") {
      expect(fs.readFileSync(`${file}:Zone.Identifier`, "utf8")).toContain("ZoneId=3");
    }
    // Touched, with nothing new in it.
    save(file, "first");
    expect(await twice(copies)).toEqual([]);
    expect(await copies.finish(only(copies))).toEqual({ done: true, saved: false });
    expect([text(id), versions(id), rows()]).toEqual(["second", 1, []]);
  });

  it("keeps what was written in a copy only for reading until the user deletes it", async () => {
    const id = attach("summary.md", "# Summary", "claude");
    const copies = start();
    const file = copies.open(id, null);
    save(file, "edited anyway");
    expect(await twice(copies)).toMatchObject([{ kind: "failed", reason: { code: "copy_changed" } }]);
    expect(await twice(copies)).toEqual([]);
    expect(await copies.finish(only(copies))).toMatchObject({ done: false, refused: { code: "copy_changed" } });
    expect(await copies.finishAll()).toEqual({ saved: 0, kept: 1 });
    const next = start();
    expect(next.recover()).toEqual({ saved: 0, removed: 0, kept: 1 });
    expect(next.list).toMatchObject([{ name: "summary.md", refused: true }]);
    expect([text(id), versions(id), fs.readFileSync(file, "utf8")]).toEqual(["# Summary", 0, "edited anyway"]);
    expect(next.discard(only(next))).toBe(true);
    expect([fs.existsSync(path.dirname(file)), rows()]).toEqual([false, []]);
  });

  describe("once its file is purged", () => {
    const purge = (id: number) =>
      store.write(() => {
        store.run("DELETE FROM attachment_versions WHERE attachment_id = ?", id);
        store.run("DELETE FROM attachments WHERE id = ?", id);
      });
    const changed = [{ kind: "failed", reason: { code: "copy_changed" } }];

    it("a copy only for reading keeps what is written in it, and goes when it is untouched", async () => {
      const [one, two] = [attach("one.md", "one", "claude"), attach("two.md", "two", "claude")];
      const copies = start();
      const file = copies.open(one, null);
      const untouched = copies.open(two, null);
      purge(one);
      purge(two);
      save(file, "edited after the purge");
      expect(await twice(copies)).toMatchObject(changed);
      expect(await copies.finishAll()).toEqual({ saved: 0, kept: 1 });
      expect([fs.readFileSync(file, "utf8"), fs.existsSync(untouched)]).toEqual(["edited after the purge", false]);
      // At the next start, and at each look after it.
      const next = start();
      expect(next.recover()).toMatchObject({ kept: 1 });
      expect(await twice(next)).toEqual([]);
      expect([next.list[0]?.refused, rows()[0]?.refused]).toEqual([true, true]);
      expect(await next.finishAll()).toEqual({ saved: 0, kept: 1 });
      expect(next.discard(only(next))).toBe(true);
      expect(fs.existsSync(file)).toBe(false);
    });

    it("a copy that was never edited goes", async () => {
      const id = attach("plan.txt", "one");
      const copies = start();
      copies.open(id, null);
      purge(id);
      expect(await copies.finishAll()).toEqual({ saved: 0, kept: 0 });
      expect([fs.existsSync(root), rows()]).toEqual([false, []]);
    });

    it("an old version named as a backup stays, whatever is beside it", async () => {
      const id = attach("plan.bak", "first");
      attachments.replaceContent(store, { id, hash: attachments.stage(store, Buffer.from("second")).hash }, H);
      const file = start().open(id, attachments.versions(store, id)[0]?.id as number);
      purge(id);
      save(file, "edited");
      fs.writeFileSync(path.join(path.dirname(file), ".DS_Store"), "Finder");
      const copies = start();
      expect(copies.recover()).toEqual({ saved: 0, removed: 0, kept: 1 });
      expect(await twice(copies)).toEqual([]);
      expect(copies.list[0]?.refused).toBe(true);
      expect(await copies.finishAll()).toEqual({ saved: 0, kept: 1 });
      expect(fs.readFileSync(file, "utf8")).toBe("edited");
      expect(copies.discard(only(copies))).toBe(true);
      expect(fs.existsSync(file)).toBe(false);
    });

    it("an old version changed just before a crash stays", () => {
      const id = attach("plan.txt", "first");
      attachments.replaceContent(store, { id, hash: attachments.stage(store, Buffer.from("second")).hash }, H);
      const file = start().open(id, attachments.versions(store, id)[0]?.id as number);
      purge(id);
      save(file, "edited, then a crash");
      expect(start().recover()).toEqual({ saved: 0, removed: 0, kept: 1 });
      expect(fs.readFileSync(file, "utf8")).toBe("edited, then a crash");
    });
  });

  it("never puts its content back over a newer one saved from another copy", async () => {
    const id = attach("plan.txt", "one");
    const copies = start();
    const file = copies.open(id, null);
    fs.renameSync(file, path.join(path.dirname(file), "renamed.txt"));
    copies.open(id, null);
    fs.writeFileSync(file, "newer");
    save(file, "newer");
    await twice(copies);
    const second = copies.list[1]?.key as number;
    expect(await copies.finish(second)).toEqual({ done: true, saved: false });
    expect([text(id), versions(id)]).toEqual(["newer", 1]);
  });

  it.each(["own", "version"] as const)("never takes along a file saved beside it (%s)", async (kind) => {
    const id = attach("plan.txt", "first");
    attachments.replaceContent(store, { id, hash: attachments.stage(store, Buffer.from("second")).hash }, H);
    const versionId = kind === "own" ? null : (attachments.versions(store, id)[0]?.id as number);
    const copies = start();
    const file = copies.open(id, versionId);
    const beside = path.join(path.dirname(file), "plan of Alexandre.txt");
    fs.writeFileSync(beside, "saved as");
    // The app lets go.
    held = 1;
    await twice(copies);
    held = 0;
    const events = [];
    for (let i = 0; i < 8; i++) events.push(...(await copies.poll()));
    const reason = { code: "left_beside", data: { file: "plan of Alexandre.txt" } };
    expect(events).toMatchObject([{ kind: "failed", reason }]);
    expect(await copies.finish(only(copies))).toMatchObject({ done: false, refused: reason });
    expect(await copies.finishAll()).toEqual({ saved: 0, kept: 1 });
    const next = start();
    expect(next.recover()).toEqual({ saved: 0, removed: 0, kept: 1 });
    expect(next.list).toMatchObject([{ name: path.basename(file), refused: true }]);
    expect(fs.readFileSync(beside, "utf8")).toBe("saved as");
    // Taken elsewhere, the copy can go.
    fs.rmSync(beside);
    expect(await next.finish(only(next))).toEqual({ done: true, saved: false });
    expect([fs.existsSync(path.dirname(file)), rows()]).toEqual([false, []]);
  });

  it("is opened anew beside a folder that holds other work", () => {
    const id = attach("plan.txt", "first");
    const copies = start();
    const file = copies.open(id, null);
    const moved = path.join(path.dirname(file), "renamed.txt");
    fs.renameSync(file, moved);
    const again = copies.open(id, null);
    expect(again).not.toBe(file);
    expect([copies.open(id, null), copies.list.length, fs.existsSync(moved)]).toEqual([again, 2, true]);
  });

  it("says by its name which version it is, and goes at the next start whatever it was called", () => {
    const id = attach("plan de Alexandre.txt", "first");
    attachments.replaceContent(store, { id, hash: attachments.stage(store, Buffer.from("second")).hash }, H);
    const [version] = attachments.versions(store, id);
    if (!version) return expect.unreachable();
    const file = start().open(id, version.id);
    expect(path.basename(file)).toMatch(/^plan de Alexandre \(version \d{4}-\d\d-\d\d \d\d\.\d\d\)\.txt$/);
    // Beside it, what the other app left.
    fs.writeFileSync(path.join(path.dirname(file), "~lock"), "");
    const french = new OpenCopies({ store, root, holders: async () => held, language: () => "fr" });
    expect(french.recover()).toEqual({ saved: 0, removed: 1, kept: 0 });
    expect([fs.existsSync(path.dirname(file)), rows()]).toEqual([false, []]);
    expect(path.basename(french.open(id, version.id))).toContain("(version du ");
  });

  it("keeps the version and the extension of a long name", () => {
    const at = new Date(2026, 10, 21, 14, 5).getTime();
    const name = versionFileName(`${"é".repeat(300)}.docx`, at, "en", 120);
    expect(name).toMatch(/^é+ \(version 2026-11-21 14\.05\)\.docx$/);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(120);
    expect(versionFileName(".env", at, "fr")).toBe(".env (version du 2026-11-21 14.05)");
  });

  it("is written again when its copy was deleted", () => {
    const id = attach("a.txt", "a");
    const copies = start();
    const file = copies.open(id, null);
    fs.rmSync(path.dirname(file), { recursive: true });
    const again = copies.open(id, null);
    expect(again).not.toBe(file);
    expect([fs.existsSync(again), copies.list.length, rows().length]).toEqual([true, 1, 1]);
  });

  it("is never a program", () => {
    const name = { win32: "setup.exe", darwin: "run.command" }[process.platform as string] ?? "launcher.desktop";
    const id = attach(name, "MZ from Alexandre");
    expect(() => start().open(id, null)).toThrow("run as a program");
    expect([fs.existsSync(root), rows()]).toEqual([false, []]);
  });

  it("is refused once when its save is over the limit, and taken when it fits again", async () => {
    const id = attach("big.bin", "small");
    const copies = start();
    const file = copies.open(id, null);
    save(file, Buffer.alloc(MAX_FILE_BYTES + 1, 7));
    expect(await twice(copies)).toMatchObject([{ kind: "failed", name: "big.bin", reason: { code: "too_large" } }]);
    expect(await twice(copies)).toEqual([]);
    expect([copies.list[0]?.refused, rows()[0]?.refused]).toEqual([true, true]);
    save(file, "small again");
    expect(await twice(copies)).toHaveLength(1);
    expect([copies.list[0]?.refused, rows()[0]?.refused]).toEqual([false, false]);
  });

  it("never writes into another file when the database was put back as it was before", async () => {
    const id = attach("a.txt", "mine");
    const copies = start();
    const file = copies.open(id, null);
    // The snapshot has neither the file nor the copy, and the next file takes the id.
    store.write(() => {
      store.run("DELETE FROM open_copies");
      store.run("DELETE FROM attachments WHERE id = ?", id);
    });
    expect(attach("other.txt", "theirs")).toBe(id);
    save(file, "mine, edited");
    expect(await twice(copies)).toMatchObject([{ kind: "failed", reason: { code: "not_found" } }]);
    expect(text(id)).toBe("theirs");
    const next = start();
    expect(next.recover()).toEqual({ saved: 0, removed: 0, kept: 1 });
    expect(next.list).toMatchObject([{ name: "a.txt", refused: true }]);
    expect([text(id), fs.readFileSync(file, "utf8")]).toEqual(["theirs", "mine, edited"]);
  });

  it("keeps a save that lands while the last one is read", async () => {
    const id = attach("a.txt", "first");
    const copies = start();
    const file = copies.open(id, null);
    save(file, "second");
    const { replaceContent } = attachments;
    const slow = vi.spyOn(attachments, "replaceContent").mockImplementationOnce((...args) => {
      const saved = replaceContent(...args);
      save(file, "third, just after");
      return saved;
    });
    expect(await copies.finish(only(copies))).toEqual({ done: true, saved: true });
    slow.mockRestore();
    expect(text(id)).toBe("third, just after");
  });

  it("stays when its file is gone but not what the app wrote beside it", async () => {
    const id = attach("a.txt", "first");
    const copies = start();
    const file = copies.open(id, null);
    fs.renameSync(file, `${file}.tmp`);
    expect(await copies.finish(only(copies))).toMatchObject({ done: false, refused: { code: "file_missing" } });
    expect(copies.list).toMatchObject([{ refused: true }]);
    fs.rmSync(`${file}.tmp`);
    expect(await copies.finish(only(copies))).toEqual({ done: true, saved: false });
  });

  it.runIf(process.platform === "darwin")("is marked as downloaded when an agent wrote it", () => {
    const file = start().open(attach("summary.md", "# Summary", "claude"), null);
    const mark = execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", file]).toString();
    expect(mark).toContain("Acta");
  });

  it("goes once the app that held it lets go", async () => {
    const id = attach("held.txt", "held");
    const copies = start();
    const file = copies.open(id, null);
    const key = only(copies);
    const polls = async (n: number) => {
      const events = [];
      for (let i = 0; i < n; i++) events.push(...(await copies.poll()));
      return events;
    };
    // Never held, as with an app that reads the file and closes it: it stays.
    held = 0;
    expect(await polls(10)).toEqual([]);
    held = 1;
    expect(await polls(2)).toEqual([]);
    held = 0;
    save(file, "held, then saved");
    expect(await polls(4)).toMatchObject([{ kind: "saved", key }]);
    // A scanner's moment starts the count again.
    held = 1;
    expect(await polls(1)).toEqual([]);
    held = 0;
    expect(await polls(4)).toEqual([]);
    expect(await polls(1)).toEqual([{ kind: "released", key }]);
    expect([text(id), fs.existsSync(file), copies.list, rows()]).toEqual(["held, then saved", false, [], []]);
  });
});

describe("the copies left by the last run", () => {
  it("are saved back and deleted", () => {
    const id = attach("plan.md", "# Plan\n");
    const file = start().open(id, null);
    save(file, "# Plan\nedited before the crash\n");
    // What the other app leaves beside it is never taken for it.
    fs.writeFileSync(path.join(path.dirname(file), "~$plan.md"), "lock");
    fs.mkdirSync(path.join(path.dirname(file), "backup"));
    expect(start().recover()).toEqual({ saved: 1, removed: 1, kept: 0 });
    expect(text(id)).toBe("# Plan\nedited before the crash\n");
    expect([fs.existsSync(root), rows()]).toEqual([false, []]);
    expect(start().recover()).toEqual({ saved: 0, removed: 0, kept: 0 });
  });

  it("are kept when their file is missing", () => {
    const id = attach("plan.md", "# Plan\n");
    const file = start().open(id, null);
    fs.renameSync(file, path.join(path.dirname(file), "~$plan.md"));
    expect(start().recover()).toEqual({ saved: 0, removed: 0, kept: 1 });
    expect([text(id), fs.existsSync(path.dirname(file)), rows().length]).toEqual(["# Plan\n", true, 1]);
  });

  it("are listed when their file is missing, and go when nothing is left", () => {
    const [one, two] = [attach("one.md", "one"), attach("two.md", "two")];
    const before = start();
    const file = before.open(one, null);
    fs.renameSync(file, path.join(path.dirname(file), "one.tmp"));
    fs.rmSync(before.open(two, null));
    const copies = start();
    expect(copies.recover()).toEqual({ saved: 0, removed: 1, kept: 1 });
    expect(copies.list).toMatchObject([{ name: "one.md", refused: true, unsaved: true }]);
    expect(copies.file(only(copies))).toBe(path.dirname(file));
  });

  it("are saved later when the database was busy, before the other app lets go", async () => {
    const id = attach("a.txt", "before");
    save(start().open(id, null), "after the crash");
    const copies = start();
    const busy = vi.spyOn(attachments, "stage").mockImplementation(() => {
      throw new Error("SQLITE_BUSY");
    });
    expect(copies.recover()).toEqual({ saved: 0, removed: 0, kept: 1 });
    expect(copies.list).toMatchObject([{ refused: false, unsaved: true }]);
    busy.mockRestore();
    held = 1;
    expect(await twice(copies)).toMatchObject([{ kind: "saved" }]);
    held = 0;
    for (let i = 0; i < 6; i++) await copies.poll();
    expect([text(id), copies.list]).toEqual(["after the crash", []]);
  });

  it("do not stop Acta when the database does not answer", () => {
    start().open(attach("a.txt", "a"), null);
    const busy = vi.spyOn(attachments, "openCopies").mockImplementation(() => {
      throw new Error("SQLITE_BUSY");
    });
    expect(start().recover()).toEqual({ saved: 0, removed: 0, kept: 0 });
    busy.mockRestore();
    expect(start().recover()).toEqual({ saved: 0, removed: 1, kept: 0 });
  });

  it.each(["openCopies", "attachmentAny"] as const)("are looked at again when %s met a busy database", async (name) => {
    const id = attach("a.txt", "before");
    const [first, second] = [start(), start()];
    save(first.open(id, null), "after the crash");
    const busy = vi.spyOn(attachments, name).mockImplementation(() => {
      throw new Error("SQLITE_BUSY");
    });
    const copies = start();
    for (const one of [copies, second]) {
      expect(one.recover()).toEqual({ saved: 0, removed: 0, kept: 0 });
      expect([one.waiting, one.list]).toEqual([true, []]);
    }
    await copies.poll();
    busy.mockRestore();
    expect(rows()).toMatchObject([{ attachmentId: id, refused: false }]);
    // Before the same file is opened anew, or at the next look.
    expect(fs.readFileSync(second.open(id, null), "utf8")).toBe("after the crash");
    await copies.poll();
    expect([copies.waiting, text(id)]).toEqual([false, "after the crash"]);
  });

  it("stay known when a snapshot is put back while Acta is closed", () => {
    const old = attach("old.txt", "old");
    const { path: snapshot } = store.snapshot("daily");
    const young = attach("young.txt", "young");
    save(start().open(old, null), "old, edited");
    const file = start().open(young, null);
    save(file, "young, edited");
    store.restoreSnapshot(snapshot);
    // The id of the young file is given to another one.
    const other = attach("other.txt", "other");
    expect(other).toBe(young);
    const copies = start();
    expect(copies.recover()).toEqual({ saved: 1, removed: 1, kept: 1 });
    expect([text(old), text(other)]).toEqual(["old, edited", "other"]);
    expect(copies.list).toMatchObject([{ name: "young.txt", refused: true }]);
    expect(fs.readFileSync(file, "utf8")).toBe("young, edited");
  });

  it("find their file again when the restore itself is undone", () => {
    const { path: snapshot } = store.snapshot("daily");
    const id = attach("young.txt", "young");
    save(start().open(id, null), "young, edited");
    store.restoreSnapshot(snapshot);
    const undo = store.snapshots().find(({ kind }) => kind === "restore");
    store.restoreSnapshot(undo?.path as string);
    expect(start().recover()).toEqual({ saved: 1, removed: 1, kept: 0 });
    expect(text(id)).toBe("young, edited");
  });

  it("are recorded again while Acta runs, should their record be lost", async () => {
    const id = attach("a.txt", "a");
    const copies = start();
    copies.open(id, null);
    store.write(() => store.run("DELETE FROM open_copies"));
    await copies.poll();
    expect(rows()).toMatchObject([{ attachmentId: id, refused: false }]);
  });

  it("are only those the database knows", () => {
    const id = attach("plan.md", "# Plan\n");
    const planted = path.join(root, "0123456789abcdef0123456789abcdef");
    fs.mkdirSync(planted, { recursive: true });
    fs.writeFileSync(path.join(planted, "plan.md"), "injected by an agent");
    const copies = start();
    expect(copies.recover()).toEqual({ saved: 0, removed: 0, kept: 0 });
    expect([text(id), versions(id), copies.list]).toEqual(["# Plan\n", 0, []]);
    expect(fs.existsSync(path.join(planted, "plan.md"))).toBe(true);
  });

  it("stay when a save was refused at quit, until the user deletes them", async () => {
    const id = attach("big.bin", "small");
    const copies = start();
    const file = copies.open(id, null);
    save(file, Buffer.alloc(MAX_FILE_BYTES + 1, 7));
    expect(await copies.finishAll()).toEqual({ saved: 0, kept: 1 });
    expect(rows()[0]?.refused).toBe(true);
    const next = start();
    expect(next.recover()).toEqual({ saved: 0, removed: 0, kept: 1 });
    expect(next.list).toMatchObject([{ name: "big.bin", refused: true }]);
    expect(text(id)).toBe("small");
    expect(next.discard(only(next))).toBe(true);
    expect([fs.existsSync(file), rows()]).toEqual([false, []]);
  });

  it("are saved into a file that is in the trash", () => {
    const id = attach("a.txt", "before");
    const file = start().open(id, null);
    moveToTrash(store, { kind: "attachment", id }, H);
    save(file, "after, in the trash");
    expect(start().recover()).toEqual({ saved: 1, removed: 1, kept: 0 });
    restore(store, { kind: "attachment", id }, H);
    expect(text(id)).toBe("after, in the trash");
  });

  it("all go as Acta quits", async () => {
    const id = attach("a.txt", "a");
    const copies = start();
    save(copies.open(id, null), "a, then more");
    expect(await copies.finishAll()).toEqual({ saved: 1, kept: 0 });
    expect([text(id), fs.existsSync(root), rows()]).toEqual(["a, then more", false, []]);
  });
});

it.runIf(process.platform === "win32")("the Restart Manager tells who holds a file", async () => {
  const file = path.join(tempDir(), "held by Alexandre.txt");
  fs.writeFileSync(file, "x");
  expect(await holders(file)).toBe(0);
  const open = fs.openSync(file, "r");
  expect(await holders(file)).toBe(1);
  fs.closeSync(open);
  expect(await holders(file)).toBe(0);
});

it("a copy's name is safe on every system", () => {
  const names = {
    "plan.pdf": "plan.pdf",
    "a/b\\c:d*e?.txt": "a_b_c_d_e_.txt",
    "report. . ": "report",
    "CON.txt": "_CON.txt",
    com1: "_com1",
    "LPT¹.log": "_LPT¹.log",
    "NUL .txt": "_NUL .txt",
    "console.txt": "console.txt",
    "COM10.txt": "COM10.txt",
    "..": "file",
    "": "file",
    " x\u0000y ": "x_y",
  };
  for (const [name, safe] of Object.entries(names)) expect(safeFileName(name)).toBe(safe);
  const long = safeFileName(`${"é".repeat(300)}.docx`);
  expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200);
  expect(long).toMatch(/é\.docx$/);
  expect(nameBudget("/data/open", "linux")).toBe(200);
  expect(nameBudget("x".repeat(150), "windows")).toBeLessThan(60);
});

it("a file is said to be in its note, by its first line", () => {
  expect(ownerLabel(store, attach("a.txt", "a"))).toBe("Agenda from Alexandre");
});

describe("a file saved out of Acta", () => {
  it("replaces another whole, or leaves it as it was", async () => {
    const dir = tempDir();
    const file = path.join(dir, "report.txt");
    fs.writeFileSync(file, "the old one");
    function* failing() {
      yield "half";
      throw new Error("the disk is full");
    }
    await expect(writeReplacing(file, failing())).rejects.toThrow();
    expect(fs.readFileSync(file, "utf8")).toBe("the old one");
    await writeReplacing(file, ["the new", " one"]);
    expect(fs.readFileSync(file, "utf8")).toBe("the new one");
    expect(fs.readdirSync(dir)).toEqual(["report.txt"]);
  });

  it("is named after its document and starts with its title", () => {
    expect(documentFileName("Storage: keys/SQLCipher?")).toBe("Storage- keys-SQLCipher-.md");
    expect(documentFileName("  ...  ")).toBe("document.md");
    expect(documentFileText("Storage", "Keys.")).toBe("# Storage\n\nKeys.\n");
    expect(documentFileText("Storage", "# Storage\nKeys.\n\n")).toBe("# Storage\nKeys.\n");
  });
});

it.skipIf(process.platform === "win32")(
  "a file saved by the user is readable as any other, or as the one it replaces",
  async () => {
    const file = path.join(tempDir(), "note.md");
    await writeReplacing(file, ["one"]);
    expect(fs.statSync(file).mode & 0o777).toBe(0o666 & ~process.umask());
    fs.chmodSync(file, 0o640);
    await writeReplacing(file, ["two"]);
    expect([fs.readFileSync(file, "utf8"), fs.statSync(file).mode & 0o777]).toEqual(["two", 0o640]);
    // A secret is for its owner alone, also in the place of a file that was not.
    await writeReplacing(file, ["key"], 0o600);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  },
);
