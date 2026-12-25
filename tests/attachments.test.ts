import { describe, expect, it } from "vitest";
import { cleanName, describe as describeFile, isTextLike, kindOf } from "../src/core/files.ts";
import type { AttachOwner } from "../src/core/model.ts";
import * as attachments from "../src/core/store/attachments.ts";
import { sweepFiles } from "../src/core/store/blobs.ts";
import {
  addNote,
  fileNotes,
  note as noteOf,
  noteToEntry,
  restoreNoteFate,
  unfileNote,
} from "../src/core/store/notes.ts";
import type { Store } from "../src/core/store/store.ts";
import { moveToTrash, restore } from "../src/core/store/trash.ts";
import { MS_PER_DAY as DAY } from "../src/core/time.ts";
import { levels, openStore, refusal } from "./helpers.ts";

const H = "human";
const HOUR = 3_600_000;

/** The start of an image: all that says what it is. */
const png = (width: number, height: number) => {
  const head = Buffer.from("\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\0\0\0\0\0", "latin1");
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return head;
};
const jpeg = (width: number, height: number, orientation?: number) => {
  const exif = Buffer.from(
    "\xff\xe1\0\x22Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\0\0\0\0\0\0\0\0",
    "latin1",
  );
  if (orientation) exif.writeUInt16LE(orientation, 28);
  const frame = Buffer.from("\xff\xc0\0\x11\x08\0\0\0\0\x03", "latin1");
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from("\xff\xd8", "latin1"), ...(orientation ? [exif] : []), frame]);
};

describe("what a file is", () => {
  it("comes from its bytes", () => {
    const type = (bytes: Buffer) => describeFile(bytes).mediaType;
    expect(type(png(4, 4))).toBe("image/png");
    expect(type(jpeg(4, 4))).toBe("image/jpeg");
    expect(type(Buffer.from("%PDF-1.7\n..."))).toBe("application/pdf");
    expect(type(Buffer.from("Notes d'Alexandre, café"))).toBe("text/plain");
    expect(type(Buffer.from("BMW, 3 plants"))).toBe("text/plain");
    expect(type(Buffer.alloc(0))).toBe("text/plain");
    expect(type(Buffer.from("PK\x03\x04\0\0binary"))).toBe("application/octet-stream");
    expect(type(Buffer.from([0xff, 0xfe, 0x41, 0]))).toBe("application/octet-stream");
    // Not an image after all, or one too large to show.
    expect(type(Buffer.from("\x89PNG\r\n\x1a\nbroken", "latin1"))).toBe("application/octet-stream");
    expect(type(png(20_000, 10))).toBe("application/octet-stream");
    // A character cut by the end of the sample is still text.
    expect(isTextLike(Buffer.from(`${"a".repeat(8191)}é`))).toBe(true);
    expect(["image/gif", "application/pdf", "text/plain", "application/zip"].map(kindOf)).toEqual([
      ...["image", "pdf", "text", "other"],
    ]);
  });

  it("says how large an image is, the way people see it", () => {
    const size = (bytes: Buffer) => {
      const { pixels } = describeFile(bytes);
      return pixels && [pixels.width, pixels.height];
    };
    expect(size(png(1000, 400))).toEqual([1000, 400]);
    expect(size(jpeg(1200, 800))).toEqual([1200, 800]);
    expect(size(jpeg(1200, 800, 3))).toEqual([1200, 800]);
    expect(size(jpeg(1200, 800, 6))).toEqual([800, 1200]);
    expect(size(Buffer.from("GIF89a\x20\x03\x58\x02", "latin1"))).toEqual([800, 600]);
    const bmp = Buffer.alloc(54);
    bmp.write("BM");
    bmp.writeUInt32LE(40, 14);
    bmp.writeInt32LE(30, 18);
    bmp.writeInt32LE(-20, 22);
    expect(size(bmp)).toEqual([30, 20]);
    const lossy = Buffer.from("RIFF\0\0\0\0WEBPVP8 \0\0\0\0\x10\0\0\x9d\x01\x2a\x20\x03\x58\x02", "latin1");
    expect(size(lossy)).toEqual([800, 600]);
    const extended = Buffer.from("RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0\0\0\0\0\x1f\x03\0\x57\x02\0", "latin1");
    expect(size(extended)).toEqual([800, 600]);
    const lossless = Buffer.from("RIFF\0\0\0\0WEBPVP8L\0\0\0\0\x2f\0\0\0\0", "latin1");
    lossless.writeUInt32LE((599 << 14) | 799, 21);
    expect(size(lossless)).toEqual([800, 600]);
  });

  it("has a name fit to show", () => {
    expect(cleanName("  plan\n2.txt ")).toBe("plan 2.txt");
    expect(cleanName("\t")).toBe("file");
    const long = cleanName(`${"é".repeat(300)}.docx`);
    expect([[...long].length, long.slice(-7)]).toEqual([255, "é….docx"]);
    expect([...cleanName("x".repeat(300))]).toHaveLength(255);
  });
});

function setup() {
  const store = openStore();
  const at = levels(store);
  const note = addNote(store, { projectId: at.project, text: "Plans" }, H);
  return { store, ...at, note, owner: { kind: "note", id: note } as AttachOwner };
}
const add = (store: Store, owner: AttachOwner, name: string, bytes: Buffer | string) => {
  const { hash } = attachments.stage(store, Buffer.from(bytes as string));
  return attachments.attach(store, { owner, name, hash }, H);
};
const names = (store: Store, owner: AttachOwner) => attachments.attachments(store, [owner]).map((a) => a.name);
const text = (store: Store, id: number) => attachments.content(store, { id }).toString();
const count = (store: Store, table: string) => store.value<number>(`SELECT count(*) FROM ${table}`);

describe("files", () => {
  it("keep their bytes, in chunks", () => {
    const { store, owner, project } = setup();
    const bytes = Buffer.alloc(2_500_000, "Alexandre ");
    const file = add(store, owner, " plan.txt\n", bytes);
    expect(file).toMatchObject({
      ...{ name: "plan.txt", size: 2_500_000, kind: "text", pixels: null, owner, projectId: project, position: 1 },
    });
    expect(count(store, "attachment_chunks")).toBe(3);
    expect(attachments.content(store, { id: file.id }).equals(bytes)).toBe(true);
    expect(attachments.content(store, { id: file.id, max: 9 }).toString()).toBe("Alexandre");
    expect(attachments.content(store, { id: add(store, owner, "empty", "").id })).toHaveLength(0);
    const image = add(store, owner, "photo", png(640, 480));
    expect(image).toMatchObject({ kind: "image", pixels: { width: 640, height: 480 } });
    expect(names(store, owner)).toEqual(["plan.txt", "empty", "photo"]);
    // Found by its text, when it is short enough to be read whole.
    add(store, owner, "names.txt", "Alexandre");
    expect(store.all("SELECT rowid FROM attachments_fts WHERE attachments_fts MATCH 'alexandre'")).toHaveLength(1);
  });

  it("store the same bytes once", () => {
    const { store, owner, project, topic } = setup();
    const other = { kind: "topic", id: topic } as AttachOwner;
    add(store, owner, "a.txt", "same");
    add(store, other, "b.txt", "same");
    expect(count(store, "attachment_blobs")).toBe(1);
    expect(attachments.fileTotals(store, project)).toEqual({ files: 2, bytes: 4 });
    expect(attachments.fileTotals(store, 99)).toEqual({ files: 0, bytes: 0 });
    expect(attachments.attachments(store, [owner, other]).map((a) => a.owner)).toEqual([owner, other]);
  });

  it("are refused past the limits, or on what cannot hold them", () => {
    const { store, owner, project } = setup();
    expect(refusal(() => attachments.stage(store, Buffer.alloc(25 * 1024 * 1024 + 1)))).toMatch(/^too_large/);
    for (let i = 0; i < 20; i++) add(store, owner, `${i}.txt`, "same");
    expect(refusal(() => add(store, owner, "21.txt", "same"))).toMatch(/^too_many_files: at most 20 files on N-/);
    const nowhere = { kind: "note", id: 99 } as AttachOwner;
    expect(refusal(() => add(store, nowhere, "a", "b"))).toBe("not_found: N-99 not found");
    const wrong = { kind: "project", id: project } as unknown as AttachOwner;
    expect(refusal(() => add(store, wrong, "a", "b"))).toMatch(/^invalid/);
  });

  it("wait an hour for their record, longer while an editor holds them", () => {
    const { store, owner } = setup();
    const { hash } = attachments.stage(store, Buffer.from("draft"));
    const now = Date.now();
    expect(sweepFiles(store, now + HOUR - 60_000).blobs).toBe(0);
    store.write(() => store.run("UPDATE attachment_blobs SET created_at = created_at - ?", 2 * HOUR));
    attachments.touchStaged(store, [hash]);
    expect(sweepFiles(store, now).blobs).toBe(0);
    expect(sweepFiles(store, now + HOUR + 60_000)).toEqual({ blobs: 1, bytes: 5 });
    expect(refusal(() => attachments.attach(store, { owner, name: "a", hash }, H))).toMatch(/^file_gone/);
    expect(count(store, "attachment_chunks")).toBe(0);
  });

  it("follow their record to the trash and back", () => {
    const { store, owner, note } = setup();
    const file = add(store, owner, "plan.txt", "plan");
    moveToTrash(store, { kind: "note", id: note }, H);
    expect(refusal(() => attachments.content(store, { id: file.id }))).toBe(`not_found: A-${file.id} not found`);
    expect(attachments.attachmentAny(store, file.id).deletedAt).not.toBeNull();
    expect(refusal(() => add(store, owner, "b", "b"))).toMatch(/^not_found/);
    restore(store, { kind: "note", id: note }, H);
    expect(text(store, file.id)).toBe("plan");
  });

  it("move with a filing and come back with its undo", () => {
    const { store, owner, note, topic } = setup();
    const file = add(store, owner, "plan.txt", "plan");
    const to = { kind: "topic", id: topic } as AttachOwner;
    add(store, to, "first.txt", "first");
    fileNotes(store, { notes: [note], to: { level: "topic", id: topic } }, H);
    expect([names(store, to), names(store, owner)]).toEqual([["first.txt", "plan.txt"], []]);
    expect(attachments.movedFrom(store, note).map((a) => a.id)).toEqual([file.id]);
    unfileNote(store, note, H);
    expect([names(store, to), names(store, owner)]).toEqual([["first.txt"], ["plan.txt"]]);
    attachments.moveAttachments(store, [file.id], to, H);
    expect(names(store, to)).toEqual(["first.txt", "plan.txt"]);
  });

  it("come back to their note out of the trash, when they went there with what it was filed in", () => {
    const { store, owner, note, topic, epic } = setup();
    const entryId = () => noteToEntry(store, { id: note, topicId: topic }, H).id;
    const cases = [
      () => ({ kind: "entry", id: entryId() }) as const,
      () => {
        fileNotes(store, { notes: [note], to: { level: "topic", id: topic } }, H);
        return { kind: "topic", id: topic } as const;
      },
      () => {
        fileNotes(store, { notes: [note], to: { level: "epic", id: epic } }, H);
        return { kind: "epic", id: epic } as const;
      },
    ];
    add(store, owner, "plan.txt", "plan");
    for (const file of cases) {
      const alone = add(store, owner, "alone.txt", "alone");
      const holder = file();
      const filed = noteOf(store, note);
      moveToTrash(store, { kind: "attachment", id: alone.id }, H);
      moveToTrash(store, holder, H);
      unfileNote(store, note, H);
      expect([holder.kind, names(store, owner)]).toEqual([holder.kind, ["plan.txt"]]);
      expect(attachments.attachmentAny(store, alone.id).deletedAt).not.toBeNull();
      // Its undo never puts them in the trash: on the topic of an entry, else they stay.
      restoreNoteFate(store, filed, H);
      expect(names(store, holder.kind === "entry" ? { kind: "topic", id: topic } : owner)).toEqual(["plan.txt"]);
      unfileNote(store, note, H);
      restore(store, holder, H);
      expect([names(store, holder), names(store, owner)]).toEqual([[], ["plan.txt"]]);
      restore(store, { kind: "attachment", id: alone.id }, H);
      expect(names(store, holder)).toEqual(["alone.txt"]);
      moveToTrash(store, { kind: "attachment", id: alone.id }, H);
    }
  });

  it("keep a thumbnail the page drew", () => {
    const { store, owner } = setup();
    const { hash } = add(store, owner, "photo", png(640, 480));
    expect(attachments.thumbnail(store, hash)).toBeNull();
    attachments.setThumbnail(store, { hash, png: png(256, 192) });
    expect(attachments.thumbnail(store, hash)).toEqual(png(256, 192));
    for (const bad of [png(300, 10), jpeg(10, 10), Buffer.from("<svg>")]) {
      expect(refusal(() => attachments.setThumbnail(store, { hash, png: bad }))).toMatch(/^invalid/);
    }
  });
});

describe("versions", () => {
  it("keep what a file was before a save from another app", () => {
    const { store, owner } = setup();
    const file = add(store, owner, "plan.txt", "first");
    const { hash } = attachments.stage(store, Buffer.from("second"));
    expect(file.versioned).toBe(false);
    expect(attachments.replaceContent(store, { id: file.id, hash }, H)).toBe(true);
    expect(attachments.replaceContent(store, { id: file.id, hash }, H)).toBe(false);
    expect(attachments.attachment(store, file.id).versioned).toBe(true);
    expect(text(store, file.id)).toBe("second");
    const [version] = attachments.versions(store, file.id);
    expect(version).toMatchObject({ size: 5, replacedBy: H });
    const versionId = version?.id ?? 0;
    expect(attachments.versionContent(store, { id: file.id, versionId }).toString()).toBe("first");
    expect(refusal(() => attachments.versionContent(store, { id: file.id, versionId: 99 }))).toMatch(/^not_found/);
    expect(attachments.storedTotals(store)).toEqual({ files: 1, bytes: 11 });
    expect(attachments.fileTotals(store, null)).toEqual({ files: 1, bytes: 6 });
    // The search follows the content.
    expect(store.all("SELECT rowid FROM attachments_fts WHERE attachments_fts MATCH 'second'")).toHaveLength(1);
  });

  it("are the last ten, and those of the last 30 days", () => {
    const { store, owner } = setup();
    const file = add(store, owner, "plan.txt", "0");
    for (let i = 1; i <= 14; i++) {
      const { hash } = attachments.stage(store, Buffer.from(String(i)));
      attachments.replaceContent(store, { id: file.id, hash }, H);
    }
    const now = Date.now();
    sweepFiles(store, now + 29 * DAY);
    expect(attachments.versions(store, file.id)).toHaveLength(14);
    expect(sweepFiles(store, now + 31 * DAY).blobs).toBe(4);
    const left = attachments.versions(store, file.id);
    expect(left).toHaveLength(10);
    const oldest = { id: file.id, versionId: left.at(-1)?.id ?? 0 };
    expect(attachments.versionContent(store, oldest).toString()).toBe("4");
  });
});

it("remembers the working copies until they are gone", () => {
  const { store, owner } = setup();
  const { id } = add(store, owner, "plan.txt", "plan");
  attachments.addOpenCopy(store, { dir: "a1", attachmentId: id, versionId: null, readOnly: false });
  attachments.addOpenCopy(store, { dir: "b2", attachmentId: id, versionId: 3, readOnly: true });
  const [first] = attachments.openCopies(store);
  attachments.updateOpenCopy(store, { ...(first as attachments.OpenCopy), refused: true });
  attachments.removeOpenCopy(store, "b2");
  expect(attachments.openCopies(store)).toEqual([
    { dir: "a1", attachmentId: id, versionId: null, readOnly: false, refused: true },
  ]);
});

describe("the files a text names", () => {
  it("are the live ones of its project", () => {
    const { store, owner, project } = setup();
    const kept = add(store, owner, "plan.png", png(4, 4));
    const gone = add(store, owner, "old.png", png(5, 5));
    moveToTrash(store, { kind: "attachment", id: gone.id }, H);
    const ids = [gone.id, kept.id, 99];
    expect(attachments.attachmentsIn(store, { projectId: project, ids }).map(({ id }) => id)).toEqual([kept.id]);
    expect(attachments.attachmentsIn(store, { projectId: project + 1, ids })).toEqual([]);
  });
});
