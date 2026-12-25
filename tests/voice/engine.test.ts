import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Engine, type EngineProcess, type Spawn } from "../../src/main/voice/engine.ts";
import type { Reply, Request } from "../../src/main/voice/worker.ts";

interface Fake extends EngineProcess {
  got: Request[];
  on: Parameters<Spawn>[0];
  ended: boolean;
}
let processes: Fake[];
/** What a process answers; null: nothing yet. */
let script: (request: Request, process: Fake) => Reply | "exit" | null;

const spawn: Spawn = (on) => {
  const fake: Fake = {
    ...{ got: [], on, ended: false },
    post(request) {
      fake.got.push(request.kind === "hear" ? { ...request, samples: request.samples.slice() } : request);
      if (request.kind === "end") return;
      queueMicrotask(() => {
        const reply = script(request, fake);
        if (reply === "exit") on.exit();
        else if (reply) on.reply(reply);
      });
    },
    end() {
      fake.ended = true;
      on.exit();
    },
  };
  processes.push(fake);
  return fake;
};
const options = { dir: "/lib", model: "/m", threads: 3, gpu: false };
const second = () => new Float32Array(16_000).fill(0.5);
const say = (request: Request): Reply => ({ ok: request.kind === "hear" ? `take ${request.take}` : null });
let now: number;
const make = () => new Engine({ spawn, nativeDir: null, now: () => now });

beforeEach(() => {
  vi.useFakeTimers();
  processes = [];
  script = say;
  now = 0;
});
afterEach(() => vi.useRealTimers());

test("loads once, hears in order and forgets the samples", async () => {
  const engine = make();
  expect(await engine.load(options)).toBeNull();
  expect(await engine.load({ ...options })).toBeNull();
  const samples = second();
  const heard = await Promise.all([engine.hear(1, "fr", samples), engine.hear(1, "fr", second())]);
  expect(heard).toEqual([
    { text: "take 1", slow: false },
    { text: "take 1", slow: false },
  ]);
  expect(samples.every((sample) => sample === 0)).toBe(true);
  expect(processes).toHaveLength(1);
  expect(processes[0]?.got.map(({ kind }) => kind)).toEqual(["load", "hear", "hear"]);
  expect(processes[0]?.got[1]).toMatchObject({ language: "fr", samples: second() });
});

test("phrases wait for the model, and hear why it did not load", async () => {
  const engine = make();
  script = () => ({ error: "model" });
  void engine.load(options);
  expect(await engine.hear(1, "en", second())).toEqual({ error: "model" });
  expect(processes[0]?.ended).toBe(true);
  script = () => "exit";
  expect(await engine.load(options)).toBe("engine");
  script = say;
  expect(await engine.load(options)).toBeNull();
});

test("a failed phrase leaves the next ones, a process that ends says so", async () => {
  const engine = make();
  await engine.load(options);
  script = () => ({ error: "failed" });
  expect(await engine.hear(1, "en", second())).toEqual({ error: "failed" });
  script = say;
  expect(await engine.hear(1, "en", second())).toMatchObject({ text: "take 1" });
  script = () => "exit";
  expect(await engine.hear(1, "en", second())).toEqual({ error: "engine" });
  expect(await engine.hear(1, "en", second())).toEqual({ error: "engine" });
  script = say;
  await engine.load(options);
  expect(await engine.hear(2, "en", second())).toMatchObject({ text: "take 2" });
});

test("a graphics card that fails gives its phrase to the processor, and is left alone", async () => {
  const engine = make();
  await engine.load({ ...options, gpu: true });
  script = (request, process) => (process === processes[0] ? "exit" : say(request));
  expect(await engine.hear(1, "en", second())).toMatchObject({ text: "take 1" });
  expect(processes[1]?.got[0]).toMatchObject({ options: { gpu: false } });
  expect(processes[1]?.got[1]).toMatchObject({ samples: second() });
  await engine.load({ ...options, gpu: true });
  expect(processes).toHaveLength(2);

  processes = [];
  const other = make();
  script = (request, process) => (process === processes[0] ? "exit" : say(request));
  expect(await other.load({ ...options, gpu: true })).toBeNull();
  expect(processes[1]?.got[0]).toMatchObject({ options: { gpu: false } });
});

test("what a take left is dropped, and never decoded", async () => {
  const engine = make();
  await engine.load(options);
  script = () => null;
  const first = engine.hear(1, "en", second());
  const left = engine.hear(1, "en", second());
  const next = engine.hear(2, "en", second());
  await vi.advanceTimersByTimeAsync(0);
  engine.end(1);
  expect(await left).toEqual({ text: "", slow: false });
  script = say;
  processes[0]?.on.reply({ ok: "late" });
  expect(await first).toMatchObject({ text: "late" });
  expect(await next).toMatchObject({ text: "take 2" });
  expect(processes[0]?.got.flatMap((one) => (one.kind === "hear" ? [one.take] : []))).toEqual([1, 2]);
});

test("a process that hangs on a dropped phrase is replaced for the next take", async () => {
  const engine = make();
  await engine.load(options);
  script = (request) => (request.kind === "hear" && request.take === 1 ? null : say(request));
  const stuck = engine.hear(1, "en", second());
  await vi.advanceTimersByTimeAsync(0);
  engine.end(1);
  const next = engine.hear(2, "en", second());
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await stuck).toEqual({ error: "engine" });
  expect(await next).toMatchObject({ text: "take 2" });
  expect(processes[0]?.ended).toBe(true);
});

test("a graphics card that hangs is given up for the processor, with the words", async () => {
  const engine = make();
  script = (request, process) => (process === processes[0] && request.kind === "hear" ? null : say(request));
  await engine.load({ ...options, gpu: true });
  const heard = engine.hear(1, "en", second());
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await heard).toMatchObject({ text: "take 1" });
  expect(processes[0]?.ended).toBe(true);
  expect(processes[1]?.got[0]).toMatchObject({ options: { gpu: false } });

  script = () => null;
  const probed = engine.probe("/lib");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await probed).toBeNull();
});

test("a phrase whose take ends while the model loads is not decoded", async () => {
  const engine = make();
  script = () => null;
  void engine.load(options);
  const heard = engine.hear(1, "en", second());
  await vi.advanceTimersByTimeAsync(0);
  engine.end(1);
  script = say;
  processes[0]?.on.reply({ ok: null });
  expect(await heard).toEqual({ text: "", slow: false });
  expect(processes[0]?.got.map(({ kind }) => kind)).toEqual(["load"]);
});

test("a library that does not load is not a damaged model", async () => {
  const engine = make();
  script = () => ({ error: "engine" });
  expect(await engine.load(options)).toBe("engine");
});

test("slow: more than three times what was said", async () => {
  const engine = make();
  await engine.load(options);
  const taking = (ms: number) => {
    script = (request) => {
      now += ms;
      return say(request);
    };
    return engine.hear(1, "en", second());
  };
  expect(await taking(3_000)).toMatchObject({ slow: false });
  expect(await taking(3_001)).toMatchObject({ slow: true });
});

test("ends after five minutes without a take", async () => {
  const engine = make();
  await engine.load(options);
  await vi.advanceTimersByTimeAsync(299_000);
  await engine.hear(1, "en", second());
  await vi.advanceTimersByTimeAsync(299_000);
  expect(processes[0]?.ended).toBe(false);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(processes[0]?.ended).toBe(true);
  expect(await engine.load(options)).toBeNull();
  expect(processes).toHaveLength(2);
});

test("the computer is looked at in a process of its own", async () => {
  const engine = make();
  script = () => ({ ok: { cores: 4, card: 0 } });
  expect(await engine.probe("/lib")).toEqual({ cores: 4, card: 0 });
  expect(processes[0]?.ended).toBe(true);
  script = () => "exit";
  expect(await engine.probe("/lib")).toBeNull();
});
