import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  checkModel,
  DownloadError,
  type DownloadRequest,
  deleteModel,
  download,
} from "../../src/core/voice/download.ts";
import { tempDir } from "../helpers.ts";

/** Made up bytes: never a model. */
const bytes = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7919 + (i >> 8)) & 255));
const expected = { file: "model.bin", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };

let dir: string;
let server: http.Server;
let url: string;
let ranges: (string | undefined)[];
let answer: (req: http.IncomingMessage, res: http.ServerResponse, count: number) => void;

const serve = (req: http.IncomingMessage, res: http.ServerResponse, from = bytes) => {
  const start = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1] ?? 0);
  if (start > 0)
    res
      .writeHead(206, { "content-range": `bytes ${start}-${from.length - 1}/${from.length}` })
      .end(from.subarray(start));
  else res.writeHead(200, { "content-length": from.length }).end(from);
};

beforeEach(async () => {
  dir = path.join(tempDir(), "models");
  ranges = [];
  answer = (req, res) => serve(req, res);
  server = http.createServer((req, res) => {
    ranges.push(req.headers.range);
    answer(req, res, ranges.length);
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/model.bin`;
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

const start = (more: Partial<DownloadRequest> = {}) =>
  download({
    ...{ url, expected, dir, fetch, freeSpace: async () => 1e12, signal: new AbortController().signal },
    progress: () => {},
    ...more,
  });
const why = async (run: Promise<void>) =>
  run.then(
    () => "done",
    (error: unknown) => (error instanceof DownloadError ? error.why : error),
  );
const files = () => fs.readdirSync(dir).toSorted();

test("a whole download is checked, named and recorded", async () => {
  const seen: (number | null)[] = [];
  await start({ progress: (done) => seen.push(done) });
  expect(fs.readFileSync(path.join(dir, "model.bin")).equals(bytes)).toBe(true);
  expect(files()).toEqual(["model.bin", "model.bin.checked"]);
  expect(seen[0]).toBe(0);
  expect(seen.slice(-2)).toEqual([bytes.length, null]);
  expect(await checkModel(dir, expected)).toBe("ready");
});

test("a cut connection leaves its part, and the next try resumes", async () => {
  answer = (req, res, count) => {
    if (count > 1) return serve(req, res);
    res.writeHead(200, { "content-length": bytes.length });
    res.write(bytes.subarray(0, 100_000), () => setTimeout(() => res.destroy(), 50));
  };
  expect(await why(start())).toBe("offline");
  const { size } = fs.statSync(path.join(dir, "model.bin.part"));
  expect(size).toBeGreaterThan(0);
  await start();
  expect(ranges).toEqual([undefined, `bytes=${size}-`]);
  expect(await checkModel(dir, expected)).toBe("ready");
});

test("from the start when the range is ignored, or is not the one asked", async () => {
  for (const headers of [undefined, { "content-range": "bytes 5-9/10" }]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "model.bin.part"), bytes.subarray(0, 1_000));
    ranges = [];
    answer = (_req, res) => void (headers && ranges.length === 1 ? res.writeHead(206, headers) : res).end(bytes);
    await start();
    expect(ranges).toEqual(["bytes=1000-", undefined]);
    expect(await checkModel(dir, expected)).toBe("ready");
    await deleteModel(dir, expected);
  }
});

test("a server that is busy leaves the part to be resumed", async () => {
  fs.mkdirSync(dir, { recursive: true });
  const part = path.join(dir, "model.bin.part");
  fs.writeFileSync(part, bytes.subarray(0, 1_000));
  answer = (_req, res) => void res.writeHead(503).end();
  expect(await why(start())).toBe("failed");
  expect(fs.statSync(part).size).toBe(1_000);
  expect(ranges).toEqual(["bytes=1000-"]);
});

test("a stale part is caught by the hash and deleted", async () => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "model.bin.part"), Buffer.alloc(1_000, 1));
  expect(await why(start())).toBe("mismatch");
  expect(files()).toEqual([]);
  await start();
});

test("a part longer than the file, and a part that is all of it", async () => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "model.bin.part"), Buffer.concat([bytes, bytes]));
  await start();
  expect(ranges).toEqual([undefined]);
  fs.renameSync(path.join(dir, "model.bin"), path.join(dir, "model.bin.part"));
  await start();
  expect(ranges).toEqual([undefined]);
  expect(await checkModel(dir, expected)).toBe("ready");
});

test("another file, longer or changed, is refused and deleted", async () => {
  for (const other of [Buffer.concat([bytes, Buffer.from("x")]), Buffer.from(bytes).fill(0, 0, 10)]) {
    answer = (req, res) => serve(req, res, other);
    expect(await why(start())).toBe("mismatch");
    expect(files()).toEqual([]);
  }
});

test("no room, no such file, no plain address", async () => {
  expect(await why(start({ freeSpace: async () => 1_000_000_000 + bytes.length - 1 }))).toBe("no_space");
  expect(ranges).toEqual([]);
  answer = (_req, res) => void res.writeHead(404).end("no");
  expect(await why(start())).toBe("failed");
  expect(await why(start({ url: "http://example.com/model.bin" }))).toBe("failed");
});

test("cancelling deletes what came", async () => {
  const cancel = new AbortController();
  answer = (_req, res) => void res.writeHead(200, { "content-length": bytes.length }).write(bytes.subarray(0, 1_000));
  const run = why(start({ signal: cancel.signal, progress: (done) => done && cancel.abort() }));
  expect(await run).toBe("cancelled");
  expect(files()).toEqual([]);
});

test("a model changed on disk is hashed again", async () => {
  await start();
  const model = path.join(dir, "model.bin");
  fs.utimesSync(model, 1, 1);
  expect(await checkModel(dir, expected)).toBe("ready");
  fs.writeFileSync(model, Buffer.alloc(bytes.length));
  expect(await checkModel(dir, expected)).toBe("damaged");
  fs.truncateSync(model, 10);
  expect(await checkModel(dir, expected)).toBe("damaged");
  await deleteModel(dir, expected);
  expect(await checkModel(dir, expected)).toBe("missing");
  expect(files()).toEqual([]);
});
