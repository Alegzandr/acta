import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { isNewer, Updater, type UpdateStep } from "../src/main/update.ts";
import { tempDir } from "./helpers.ts";

const PACKAGE = Buffer.from("the new version");
const NAME = "Acta-0.9.0-linux-x64-full.nupkg";
const asset = {
  Version: "0.9.0",
  Type: "Full",
  FileName: NAME,
  SHA256: createHash("sha256").update(PACKAGE).digest("hex").toUpperCase(),
  Size: PACKAGE.length,
};

interface Setup {
  assets?: unknown[];
  body?: Buffer;
  fetch?: (url: string) => Promise<Response>;
  dir?: string;
  apply?: () => Promise<void>;
}

function updater({ assets = [asset], body = PACKAGE, fetch, apply, dir = path.join(tempDir(), "update") }: Setup = {}) {
  const applied: string[] = [];
  const asked: string[] = [];
  const lines: string[] = [];
  const steps: UpdateStep[] = [];
  const serve = async (url: string) =>
    url.endsWith(".json") ? Response.json({ Assets: assets }) : new Response(new Uint8Array(body));
  const made = new Updater({
    installed: { version: "0.8.0", apply: apply ?? (async (from) => void applied.push(from)) },
    dir,
    channel: "linux-x64",
    base: "https://feed.test/",
    fetch: (url) => {
      asked.push(url);
      return (fetch ?? serve)(url);
    },
    log: (line) => lines.push(line),
    tell: (step) => steps.push(step),
    ready: () => lines.push("ready"),
  });
  return { updater: made, applied, asked, lines, steps, dir };
}

test("versions compare by number", () => {
  expect(isNewer("0.10.0", "0.9.9")).toBe(true);
  expect(isNewer("0.8.0", "0.8.0")).toBe(false);
  expect(isNewer("0.8.0", "0.8.0-rc.1")).toBe(true);
  expect(isNewer("0.7.9", "0.8.0")).toBe(false);
});

test("a new version is downloaded, checked and applied at launch", async () => {
  const { updater: u, applied, asked, steps, dir } = updater();
  expect(await u.atLaunch(false)).toBe(true);
  expect(applied).toEqual([dir]);
  expect(steps).toEqual([{ step: "downloading", done: 0 }, { step: "downloading", done: 1 }, { step: "restarting" }]);
  expect(asked).toEqual(["https://feed.test/releases.linux-x64.json", `https://feed.test/${NAME}`]);
  expect(fs.readFileSync(path.join(dir, NAME))).toEqual(PACKAGE);
});

test("a launch by the updater downloads and never applies", async () => {
  const { updater: u, applied, lines, steps, dir } = updater();
  expect(await u.atLaunch(true)).toBe(false);
  await expect.poll(() => fs.existsSync(path.join(dir, "releases.linux-x64.json"))).toBe(true);
  expect(applied).toEqual([]);
  expect(steps).toEqual([]);
  // Told to the person: a restart applies it.
  expect(lines.at(-1)).toBe("ready");
});

test("a package from an earlier launch is applied offline", async () => {
  const first = updater();
  await first.updater.atLaunch(true);
  await expect.poll(() => fs.existsSync(path.join(first.dir, "releases.linux-x64.json"))).toBe(true);
  const second = updater({ dir: first.dir, fetch: () => Promise.reject(new Error("offline")) });
  expect(await second.updater.atLaunch(false)).toBe(true);
  expect(second.asked).toEqual([]);
});

test("a package that cannot be applied is dropped, and the feed is asked", async () => {
  const first = updater();
  await first.updater.atLaunch(true);
  await expect.poll(() => fs.existsSync(path.join(first.dir, "releases.linux-x64.json"))).toBe(true);
  let tries = 0;
  const apply = async () => {
    tries++;
    throw new Error("no");
  };
  const newer = { ...asset, Version: "0.10.0", FileName: "Acta-0.10.0-linux-x64-full.nupkg" };
  const second = updater({ dir: first.dir, apply, assets: [newer] });
  expect(await second.updater.atLaunch(false)).toBe(false);
  await expect.poll(() => second.lines.at(-1)).toBe("ready");
  // Once in a launch, whatever the feed has.
  expect(tries).toBe(1);
  expect(second.steps).toEqual([{ step: "restarting" }, { step: "failed" }]);
  expect(fs.readdirSync(first.dir).sort()).toEqual([newer.FileName, "releases.linux-x64.json"]);
});

test.each([
  ["a damaged package", { body: Buffer.from("something else!") }],
  ["no network", { fetch: () => Promise.reject(new Error("offline")) }],
  ["a refusal", { fetch: async () => new Response(null, { status: 503 }) }],
  ["no newer version", { assets: [{ ...asset, Version: "0.8.0" }] }],
  ["a name that is a path", { assets: [{ ...asset, FileName: "../evil.nupkg" }] }],
  ["a feed that is not one", { assets: ["nonsense", null] }],
] satisfies [string, Setup][])("%s opens the app as it is, and keeps nothing", async (_, setup) => {
  const { updater: u, applied, dir } = updater(setup);
  expect(await u.atLaunch(false)).toBe(false);
  expect(applied).toEqual([]);
  expect(fs.existsSync(path.join(dir, NAME))).toBe(false);
});

test("a package larger than announced is not read to its end", async () => {
  let sent = 0;
  const endless = new ReadableStream({
    pull(stream) {
      // Ends all the same, or a failure would fill the disk.
      if (++sent > 1_000) stream.close();
      else stream.enqueue(new Uint8Array(PACKAGE));
    },
  });
  const fetch = async (url: string) =>
    url.endsWith(".json") ? Response.json({ Assets: [asset] }) : new Response(endless);
  const { updater: u, applied, lines } = updater({ fetch });
  expect(await u.atLaunch(false)).toBe(false);
  expect(applied).toEqual([]);
  expect(sent).toBeLessThan(10);
  expect(lines.join()).toContain("too large");
});

test("a slow feed does not hold the window", async () => {
  const { updater: u, applied } = updater({ fetch: () => new Promise(() => {}) });
  const started = Date.now();
  expect(await u.atLaunch(false)).toBe(false);
  expect(Date.now() - started).toBeLessThan(3_000);
  expect(applied).toEqual([]);
});
