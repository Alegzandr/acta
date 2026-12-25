import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setImmediate } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { encrypt } from "../src/core/age.ts";
import {
  checkBackupFile,
  documentText,
  lastExportAt,
  readBackup,
  recordExport,
  writeBackup,
} from "../src/core/exchange/backup.ts";
import { checkFilesFit, exportFile } from "../src/core/exchange/export.ts";
import { importFile } from "../src/core/exchange/import.ts";
import { DocumentScanner } from "../src/core/exchange/scan.ts";
import { attach, attachments, content, fileTotals, stage } from "../src/core/store/attachments.ts";
import { addNote, inbox } from "../src/core/store/notes.ts";
import { createProject, createTopic, projects } from "../src/core/store/records.ts";
import type { Store } from "../src/core/store/store.ts";
import { exported, openStore, refusal, refused, tempDir } from "./helpers.ts";

const H = "human";
const PASSPHRASE = Buffer.from("correct horse battery");
const FAST = { files: true, replace: true, logN: 4 };
const FIXTURE = path.join(import.meta.dirname, "fixtures", "alexandre-0.7.0.acta-backup");

const attachTo = (store: Store, note: number, name: string, bytes: Buffer) =>
  attach(store, { owner: { kind: "note", id: note }, name, hash: stage(store, bytes).hash }, H);

/** A project, a topic, a note and a 1.5 MiB file. */
function filled(): Store {
  const store = openStore();
  const projectId = createProject(store, { title: "Alexandre's garden" }, H);
  createTopic(store, { projectId, title: "Plant the hedge", description: 'Ask about "boxwood" \\ é' }, H);
  const note = addNote(store, { projectId, text: "Order 40 plants" }, H);
  attachTo(store, note, "plan.bin", Buffer.from(Array.from({ length: 1536 * 1024 }, (_, i) => (i * 7) % 251)));
  return store;
}

async function backupOf(store: Store): Promise<string> {
  const file = path.join(tempDir(), "acta-2026-11-22.acta-backup");
  await writeBackup(store, exportFile(store, null), file, PASSPHRASE, FAST);
  return file;
}

/** A backup file that holds any document. */
async function sealed(document: string): Promise<string> {
  const file = path.join(tempDir(), "x.acta-backup");
  fs.writeFileSync(file, await encrypt(Buffer.from(document), PASSPHRASE, 4));
  return file;
}

/** The document as text, and back, in pieces of `size` bytes. */
function scanned(text: string, size: number) {
  const scanner = new DocumentScanner();
  const bytes = Buffer.from(text);
  for (let at = 0; at < bytes.length; at += size) scanner.push(bytes.subarray(at, at + size));
  return scanner.document();
}

const textOf = (store: Store, files = true) => [...documentText(store, exportFile(store, null), files)].join("");

describe("a backup", () => {
  it("round trips with its files and holds no plaintext", async () => {
    const store = filled();
    const file = await backupOf(store);
    const bytes = fs.readFileSync(file).toString("latin1");
    expect(bytes.startsWith("age-encryption.org/v1\n-> scrypt ")).toBe(true);
    for (const word of ["Alexandre", "hedge", "boxwood", "acta", "plan.bin"]) expect(bytes).not.toContain(word);
    expect(fs.readdirSync(path.dirname(file))).toHaveLength(1);
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);

    const back = await readBackup(file, PASSPHRASE);
    expect(back).toEqual({ ...exported(store), exported_at: back.exported_at });

    const other = openStore();
    const report = importFile(other, back);
    expect([report.projects.created, report.attachments.created, report.filesMissing]).toEqual([1, 1, []]);
    expect({ ...exported(other), exported_at: 0 }).toEqual({ ...back, exported_at: 0 });
  });

  it("made by Acta 0.7.0 still opens", async () => {
    const back = await readBackup(FIXTURE, PASSPHRASE);
    expect([back.version, back.projects[0]?.title, back.notes[0]?.text]).toEqual([
      ...[6, "Alexandre's garden", "Order 40 plants"],
    ]);
    const store = openStore();
    importFile(store, back);
    const [project] = projects(store);
    const [note] = inbox(store, project?.id as number).items;
    const [file] = attachments(store, [{ kind: "note", id: note?.id as number }]);
    expect(Buffer.from(content(store, { id: file?.id as number })).toString()).toBe(
      "Boxwood, 40 plants, 30 cm apart.\n",
    );
    expect(fileTotals(store, null)).toMatchObject({ files: 1 });
  });

  it("opens with its passphrase only", async () => {
    const file = await backupOf(filled());
    expect(await refused(readBackup(file, Buffer.from("correct horse batterY")))).toMatch(/^wrong_passphrase/);
  });

  it("is refused whole when it is damaged or cut", async () => {
    const good = fs.readFileSync(await backupOf(filled()));
    const file = path.join(tempDir(), "damaged.acta-backup");
    const read = (bytes: Buffer) => {
      fs.writeFileSync(file, bytes);
      return refused(readBackup(file, PASSPHRASE));
    };
    const flipped = Buffer.from(good);
    flipped[good.length >> 1] = (good[good.length >> 1] as number) ^ 1;
    expect(await read(flipped)).toMatch(/^damaged/);
    for (const kept of [good.length - 100, Math.floor(good.length / 3), 200]) {
      expect(await read(good.subarray(0, kept))).toMatch(/^damaged/);
    }
    expect(await read(Buffer.alloc(0))).toBe("invalid: this is not an Acta backup");
    expect(await read(Buffer.from(textOf(openStore())))).toBe("invalid: this is not an Acta backup");
  });

  it("is refused before scrypt when it asks for too much work", async () => {
    const text = fs.readFileSync(FIXTURE).toString("latin1");
    const file = path.join(tempDir(), "hostile.acta-backup");
    fs.writeFileSync(file, Buffer.from(text.replace(/^(-> scrypt \S+) 18$/m, "$1 21"), "latin1"));
    expect(await refused(readBackup(file, PASSPHRASE))).toBe("invalid: this is not an Acta backup");
  });

  it("says when its document is older, newer or not Acta's", async () => {
    const document = JSON.parse(textOf(filled()));
    const read = async (value: unknown) => refused(readBackup(await sealed(JSON.stringify(value)), PASSPHRASE));
    expect(await read({ ...document, version: 4 })).toMatch(/^format_too_old/);
    expect(await read({ ...document, version: 10, projects: "changed" })).toMatch(/^format_too_new/);
    expect(await read("just a note")).toMatch(/^invalid/);
    expect(await read(null)).toMatch(/^invalid/);
    expect(await read({ format: "x", version: 5 })).toMatch(/^invalid/);
    expect(await refused(readBackup(await sealed("just a note"), PASSPHRASE))).toMatch(/^invalid/);
    const [topic] = document.topics;
    expect(await read({ ...document, topics: [{ ...topic, due_on: "friday" }] })).toMatch(/^invalid.*due_on/);
  });

  it("is not read past the limit", async () => {
    const file = await backupOf(filled());
    expect(await refused(readBackup(file, PASSPHRASE, 2_000_000))).toMatch(/^too_large/);
    expect(await refused(checkBackupFile(file, 64 * 1024))).toMatch(/^too_large/);
    expect(await refused(checkBackupFile(file))).toBe("no error");
  });

  it("needs a passphrase of 8 characters, and never overwrites unless asked", async () => {
    const store = filled();
    const file = path.join(tempDir(), "short.acta-backup");
    const write = (passphrase: string, replace: boolean) =>
      refused(writeBackup(store, exportFile(store, null), file, Buffer.from(passphrase), { ...FAST, replace }));
    expect(await write("seven77", true)).toMatch(/^passphrase_too_short/);
    expect(await write("séven77", true)).toMatch(/^passphrase_too_short/);
    expect(fs.readdirSync(path.dirname(file))).toEqual([]);
    fs.writeFileSync(file, "keep");
    expect(await write("éléphant", false)).toMatch(/EEXIST/);
    expect(fs.readFileSync(file, "utf8")).toBe("keep");
    expect(await write("éléphant", true)).toBe("no error");
    expect(fs.readdirSync(path.dirname(file))).toEqual(["short.acta-backup"]);
  });

  it("leaves nothing behind when a file is deleted while it is written", async () => {
    const store = filled();
    const document = exportFile(store, null);
    const file = path.join(tempDir(), "gone.acta-backup");
    store.write(() => {
      for (const table of ["attachments", "attachment_chunks", "attachment_blobs"]) store.run(`DELETE FROM ${table}`);
    });
    for (const replace of [true, false]) {
      const written = writeBackup(store, document, file, PASSPHRASE, { ...FAST, replace });
      expect(await refused(written)).toMatch(/^file_gone/);
    }
    expect(fs.readdirSync(path.dirname(file))).toEqual([]);
  });

  it("is not written with half a file, when it is deleted meanwhile", async () => {
    const store = openStore();
    const note = addNote(store, { projectId: createProject(store, { title: "Acta" }, H), text: "Big" }, H);
    attachTo(store, note, "big.bin", randomBytes(5_000_000));
    const file = path.join(tempDir(), "half.acta-backup");
    const written = writeBackup(store, exportFile(store, null), file, PASSPHRASE, { ...FAST, replace: false });
    const outcome = refused(written);
    while (!fs.existsSync(file) || fs.statSync(file).size < 1_000_000) await setImmediate();
    store.write(() => {
      for (const table of ["attachments", "attachment_chunks", "attachment_blobs"]) store.run(`DELETE FROM ${table}`);
    });
    expect(await outcome).toMatch(/^file_gone/);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("names a stored file that is damaged", async () => {
    const store = filled();
    const file = path.join(tempDir(), "damaged.acta-backup");
    store.write(() => store.run("UPDATE attachment_chunks SET data = zeroblob(length(data))"));
    const written = writeBackup(store, exportFile(store, null), file, PASSPHRASE, { ...FAST, replace: false });
    expect(await refused(written)).toMatch(/^damaged.*content of \S+-\d+ is damaged/);
  });

  it("is not written larger than an import reads, its records counted", async () => {
    const store = filled();
    const file = path.join(tempDir(), "large.acta-backup");
    const options = { ...FAST, files: false, replace: false, limit: 1000 };
    expect(await refused(writeBackup(store, exportFile(store, null), file, PASSPHRASE, options))).toMatch(/^too_large/);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("without files keeps their names, and links those that are already here", async () => {
    const store = filled();
    const file = path.join(tempDir(), "light.acta-backup");
    await writeBackup(store, exportFile(store, null), file, PASSPHRASE, { ...FAST, files: false });
    expect(fs.statSync(file).size).toBeLessThan(20_000);
    const light = await readBackup(file, PASSPHRASE);
    expect(importFile(openStore(), light)).toMatchObject({ attachments: { created: 0 }, filesMissing: ["plan.bin"] });
    expect(importFile(store, light).filesMissing).toEqual([]);
  });

  it("is refused with files that an import could not read", () => {
    const store = openStore();
    const note = addNote(store, { projectId: createProject(store, { title: "Acta" }, H), text: "Big" }, H);
    attachTo(store, note, "big.bin", randomBytes(30_000));
    const file = exportFile(store, null);
    expect(refusal(() => checkFilesFit(file, 20_000))).toMatch(/^too_large/);
    expect(refusal(() => checkFilesFit(file, 1_000_000))).toBe("no error");
  });

  it("is remembered as the last one made", () => {
    const store = openStore();
    expect(lastExportAt(store)).toBeNull();
    recordExport(store, 1234);
    expect(lastExportAt(store)).toBe(1234);
  });
});

describe("the document", () => {
  it("reads the same however it is cut", () => {
    const store = openStore();
    const projectId = createProject(store, { title: 'blobs": [{"content": "AAAA' }, H);
    const note = addNote(store, { projectId, text: '\\" content: é 😀 \\' }, H);
    attachTo(store, note, "content", Buffer.from("one"));
    attachTo(store, note, 'na"me\\', Buffer.from("two, longer"));
    attachTo(store, note, "empty", Buffer.alloc(0));
    const text = textOf(store);
    expect(JSON.parse(text).blobs).toHaveLength(3);
    const whole = scanned(text, text.length * 4);
    expect(whole).toEqual({ ...exported(store), exported_at: whole.exported_at });
    for (const size of [1, 2, 3, 7, 64]) expect(scanned(text, size)).toEqual(whole);
    // As the Rust app wrote it.
    expect(scanned(JSON.stringify(JSON.parse(text), null, 2), 5)).toEqual(whole);
  });

  it("refuses a content that is not a string, or too long", () => {
    const document = JSON.parse(textOf(filled()));
    for (const content of [["AAAA"], { a: 1 }, true]) {
      const blobs = [{ ...document.blobs[0], content }];
      expect(refusal(() => scanned(JSON.stringify({ ...document, blobs }), 4096))).toMatch(/^invalid/);
    }
    const blobs = [{ ...document.blobs[0], content: "A".repeat(35_000_000) }];
    expect(refusal(() => scanned(JSON.stringify({ ...document, blobs }), 1 << 20))).toMatch(/^invalid.*25 MB/);
  });

  it("marks folders as local, which the Rust app needs to read them", () => {
    const store = openStore();
    const project = createProject(store, { title: "Acta" }, H);
    store.write(() =>
      store.run(
        `INSERT INTO folders (uuid, project_id, path, position, created_at, updated_at, updated_by)
         VALUES ('f', ?, '/home/alexandre/acta', 0, 1, 1, 'human')`,
        project,
      ),
    );
    expect(JSON.parse(textOf(store)).folders[0]).toMatchObject({ local: true, project: expect.any(String) });
  });
});
