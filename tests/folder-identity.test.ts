import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import * as identity from "../src/core/folder-identity.ts";
import { canonical } from "../src/core/folder-path.ts";
import { tempDir } from "./helpers.ts";

const root = () => canonical(tempDir());
const make = (...parts: string[]) => {
  const dir = path.join(...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const read = (dir: string) => identity.readIdentitySync(dir) as identity.Identity;
const known = (id: number, dir: string): identity.KnownFolder => ({
  id,
  path: dir,
  identity: identity.encodeIdentity(read(dir)),
});
const search = (from: string, its: identity.Identity) =>
  identity.findMoved(from, its, { left: identity.SEARCH_BUDGET });

it("an identity round trips and survives a rename", async () => {
  const dir = root();
  const a = make(dir, "acta");
  const before = read(a);
  expect(identity.decodeIdentity(identity.encodeIdentity(before))).toEqual(before);
  for (const bad of ["v2:1:2:-", "v1:1:2:-:x", "v1:1:2:", ""]) expect(identity.decodeIdentity(bad)).toBeNull();
  fs.renameSync(a, path.join(dir, "acta-old"));
  expect(identity.sameIdentity(before, read(path.join(dir, "acta-old")))).toBe(true);
  expect(identity.sameIdentity(before, read(make(dir, "other")))).toBe(false);
  expect(identity.readIdentitySync(a)).toBeNull();
  fs.writeFileSync(path.join(dir, "file"), "x");
  expect(identity.readIdentitySync(path.join(dir, "file"))).toBeNull();
  expect(await identity.isFolder(path.join(dir, "file"))).toBe(false);
});

it("a creation time known on one side only does not decide", () => {
  const a = { volume: 1n, file: 2n, born: 5n };
  expect(identity.sameIdentity(a, { ...a, born: null })).toBe(true);
  expect(identity.sameIdentity(a, { ...a, born: 6n })).toBe(false);
});

it("finds a folder moved into a sibling, out of its parent or with its parent", async () => {
  const dir = root();
  const a = make(dir, "work", "acta");
  const its = read(a);
  const into = path.join(make(dir, "work", "archive"), "acta");
  fs.renameSync(a, into);
  expect(await search(a, its)).toBe(into);
  fs.renameSync(into, a);
  expect(await search(into, its)).toBe(a);
  fs.renameSync(path.join(dir, "work"), path.join(dir, "jobs"));
  expect(await search(a, its)).toBe(path.join(dir, "jobs", "acta"));
});

it("does not follow a folder into the trash", async () => {
  const dir = root();
  const a = make(dir, "proj");
  const its = read(a);
  let at = a;
  for (const bin of [["$RECYCLE.BIN", "S-x"], [".Trash"], [".local", "share", "Trash"]]) {
    const to = path.join(make(dir, ...bin), "proj");
    fs.renameSync(at, to);
    at = to;
    expect(await search(a, its)).toBeNull();
  }
  fs.renameSync(at, path.join(dir, "proj-restored"));
  expect(await search(a, its)).toBe(path.join(dir, "proj-restored"));
  expect(identity.inTrash(["", "media", "usb", ".Trash-1000", "files"].join(path.sep))).toBe(true);
  expect(identity.inTrash(["", "home", "alexandre", "share", "Trash-notes"].join(path.sep))).toBe(false);
});

it("shares its budget between searches", async () => {
  const dir = root();
  const a = make(dir, "a");
  const its = read(a);
  fs.renameSync(a, path.join(dir, "b"));
  expect(await identity.findMoved(a, its, { left: 0 })).toBeNull();
  const budget = { left: identity.SEARCH_BUDGET };
  expect(await identity.findMoved(a, its, budget)).toBe(path.join(dir, "b"));
  expect(budget.left).toBeLessThan(identity.SEARCH_BUDGET);
});

it("searches again on focus only, at most once a minute", async () => {
  const a = make(root(), "acta");
  const folders = [known(1, a)];
  fs.rmdirSync(a);
  const monitor = new identity.FolderMonitor();
  await monitor.pass(folders, false, 0);
  await monitor.pass(folders, false, 1_000);
  await monitor.pass(folders, true, 2_000);
  expect(monitor.searches).toBe(1);
  await monitor.pass(folders, true, 61_000);
  await monitor.pass(folders, false, 200_000);
  expect(monitor.searches).toBe(2);
});

it("learns an identity once, and again when thorough", async () => {
  const a = make(root(), "acta");
  const folder = known(1, a);
  const monitor = new identity.FolderMonitor();
  const { learned } = await monitor.pass([{ ...folder, identity: null }], false);
  expect(learned).toEqual([folder]);
  expect((await monitor.pass([folder], true)).learned).toEqual([]);
  const old = { ...folder, identity: "v1:1:2:-" };
  expect((await monitor.pass([old], false)).learned).toEqual([]);
  expect((await monitor.pass([old], true)).learned).toEqual([folder]);
});

it("polling never stops a rename of the folder or of its parent", async () => {
  const dir = root();
  let up = make(dir, "work");
  let here = make(up, "acta");
  const folders = [known(1, here)];
  const monitor = new identity.FolderMonitor();
  let polling = true;
  const passes = (async () => {
    let n = 0;
    for (; polling; n++) await monitor.pass(folders, false);
    return n;
  })();
  // Listing a directory holds it for a moment, as the file manager does: tried again, as it offers.
  const rename = async (from: string, to: string) => {
    for (let tries = 0; ; tries++) {
      try {
        return await fs.promises.rename(from, to);
      } catch (error) {
        if (tries === 5) throw error;
        await new Promise((done) => setTimeout(done, 50));
      }
    }
  };
  for (let i = 0; i < 20; i++) {
    const next = path.join(up, `acta-${i}`);
    await rename(here, next);
    const nextUp = path.join(dir, `work-${i}`);
    await rename(up, nextUp);
    here = path.join(nextUp, `acta-${i}`);
    up = nextUp;
  }
  polling = false;
  expect(await passes).toBeGreaterThan(0);
  expect(fs.existsSync(here)).toBe(true);
});
