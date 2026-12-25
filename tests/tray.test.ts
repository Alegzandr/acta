import { beforeEach, describe, expect, it } from "vitest";
import type { Attachment, AttachOwner } from "../src/core/model.ts";
import { middleName, openable, pastedName, stripOrder, textView } from "../src/renderer/attach/model.ts";
import { FILE_BYTES_MAX, Tray, type TrayStore } from "../src/renderer/attach/tray.ts";
import type { Change } from "../src/renderer/undo.ts";
import { translator } from "../src/shared/i18n/index.ts";

const NOTE: AttachOwner = { kind: "note", id: 7 };
const file = (name: string, text = name) => ({ name, source: new Blob([text]) });
const sized = (name: string, size: number) => ({
  name,
  source: { size, arrayBuffer: async () => new ArrayBuffer(1) } as Blob,
});

let attached: string[];
let undos: Change[];
/** Contents the store no longer has. */
let swept: Set<string>;
let hold: Promise<void> | null;
let tray: Tray;
const names = () => tray.shown.files.map(({ name }) => name);
/** Every file has been stored. */
const stored = async () => {
  while (tray.shown.files.some(({ staged }) => !staged)) await new Promise((done) => setTimeout(done, 1));
};

beforeEach(() => {
  attached = [];
  undos = [];
  swept = new Set();
  hold = null;
  const store: TrayStore = {
    async stage(bytes) {
      await hold;
      return { ok: { hash: `h${bytes.length}`, size: bytes.length, kind: "text", pixels: null } };
    },
    async attach(_owner, name, hash) {
      if (swept.delete(hash)) return { error: { code: "file_gone", message: "", data: {} } };
      if (attached.length >= 3) return { error: { code: "too_many_files", message: "", data: {} } };
      attached.push(name);
      return { ok: { id: attached.length, projectId: 1, name } as Attachment };
    },
    pushUndo: (change) => void undos.push(change),
  };
  tray = new Tray(store);
});

describe("the files an editor adds", () => {
  it("are stored at once and get their record when the text is saved, one step to undo for each drop", async () => {
    tray.add([file("a.txt"), file("b.txt")]);
    tray.add([file("c.txt")]);
    expect(names()).toEqual(["a.txt", "b.txt", "c.txt"]);
    await stored();
    expect(tray.hashes).toHaveLength(3);
    await tray.commit(NOTE);
    expect(attached).toEqual(["a.txt", "b.txt", "c.txt"]);
    expect(tray.empty).toBe(true);
    expect(undos.map(({ undo }) => (undo as { calls: unknown[] }).calls.length)).toEqual([2, 1]);
  });

  it("leave nothing said once their note is saved, unless they were added to a record at rest", async () => {
    tray.add([sized("large.bin", FILE_BYTES_MAX - 1), sized("huge.bin", FILE_BYTES_MAX + 1)]);
    expect(tray.shown).toMatchObject({ refusals: [{ why: "too_large" }], notice: true });
    await tray.commit(NOTE, { atRest: true });
    expect(tray.shown).toMatchObject({ files: [], refusals: [{ why: "too_large" }] });
    // Also when no file was left to follow.
    await tray.commit(NOTE);
    expect(tray.shown).toEqual({ files: [], refusals: [], notice: false });
  });

  it("do not hold the save back while they are stored", async () => {
    let release = () => {};
    hold = new Promise((done) => {
      release = done;
    });
    tray.add([file("slow.txt")]);
    const saved = tray.commit(NOTE);
    expect([tray.empty, attached]).toEqual([true, []]);
    release();
    await saved;
    expect(attached).toEqual(["slow.txt"]);
  });

  it("are each said to be lost when they cannot be read, though their text is saved", async () => {
    const moved = (name: string) => ({
      name,
      source: { size: 1, arrayBuffer: () => Promise.reject(new Error("moved")) } as unknown as Blob,
    });
    const lost: unknown[] = [];
    tray.onLost = (refusals) => lost.push(...refusals);
    tray.add([file("a.txt"), moved("b.txt"), moved("c.txt")]);
    await tray.commit(NOTE);
    expect(attached).toEqual(["a.txt"]);
    expect(lost).toEqual(["b.txt", "c.txt"].map((name) => ({ why: "unreadable", name })));
    expect(tray.shown.refusals).toEqual([]);
  });

  it("stop at 25 MB each and 20 in all, those of the record included", () => {
    tray.add([sized("big.bin", FILE_BYTES_MAX + 1), sized("scan.tif", FILE_BYTES_MAX)]);
    expect(names()).toEqual(["scan.tif"]);
    expect(tray.shown).toMatchObject({ refusals: [{ why: "too_large", name: "big.bin" }], notice: true });
    tray.held = 18;
    tray.add([file("20.txt"), file("21.txt"), file("22.txt")]);
    expect(names()).toEqual(["scan.tif", "20.txt"]);
    expect(tray.shown.refusals).toEqual([{ why: "too_many" }]);
  });

  it("say which one could not be read, or found no room once saved", async () => {
    const folder = { size: 0, arrayBuffer: () => Promise.reject(new Error("a folder")) } as unknown as Blob;
    tray.add([{ name: "Folder", source: folder }, file("a.txt")]);
    await stored();
    expect(names()).toEqual(["a.txt"]);
    expect(tray.shown.refusals).toEqual([{ why: "unreadable", name: "Folder" }]);
    tray.add([file("b.txt"), file("c.txt"), file("d.txt"), file("e.txt")]);
    const lost: unknown[] = [];
    tray.onLost = (refusals) => void lost.push(...refusals);
    await tray.commit(NOTE);
    expect(attached).toHaveLength(3);
    expect(lost).toEqual([{ why: "too_many" }]);
  });

  it("are stored again when they waited so long that the store let them go", async () => {
    tray.add([file("a.txt"), file("plan.txt")]);
    await stored();
    swept.add("h5");
    await tray.commit(NOTE);
    expect(attached).toEqual(["a.txt", "plan.txt"]);
  });

  it("go when they are taken out or the editor is closed", async () => {
    tray.add([file("a.txt"), file("b.txt")]);
    tray.remove(tray.shown.files[0]?.key as number);
    expect(names()).toEqual(["b.txt"]);
    tray.discard();
    await tray.commit(NOTE);
    expect([tray.empty, attached]).toEqual([true, []]);
  });
});

it("a long name is cut in the middle and keeps its extension", () => {
  expect(middleName("agenda.pdf")).toBe("agenda.pdf");
  const cut = middleName("Quarterly-review-of-the-storage-final.pdf");
  expect([...cut]).toHaveLength(28);
  expect(cut).toMatch(/^Quarterly-revi.*….*nal\.pdf$/);
  expect([...middleName("a".repeat(60))]).toHaveLength(28);
});

it("a pasted image is named after its time, in digits", () => {
  const at = new Date(2026, 10, 21, 14, 5);
  expect(pastedName(translator("en"), at)).toBe("Pasted image 2026-11-21 14.05.png");
  expect(pastedName(translator("fr"), at)).toContain("2026-11-21 14.05.png");
});

it("images come first", () => {
  const files = [{ kind: "text" }, { kind: "image" }, { kind: "other" }, { kind: "image" }] as const;
  expect(stripOrder(files).map((one) => files.indexOf(one))).toEqual([1, 3, 0, 2]);
});

it("the start of a text never ends inside a character", () => {
  const bytes = new TextEncoder().encode("Café");
  expect(textView(bytes.subarray(0, 4), bytes.length)).toEqual({ text: "Caf", cut: true });
  expect(textView(bytes, bytes.length)).toEqual({ text: "Café", cut: false });
});

it("a program is not offered to another app", () => {
  const named = (name: string) => ({ name }) as Attachment;
  expect(openable(named("setup.exe"), "win32")).toBe(false);
  expect(openable(named("plan.docx"), "win32")).toBe(true);
  expect(openable(named("launcher.desktop"), "linux")).toBe(false);
});
