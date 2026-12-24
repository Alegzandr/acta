import fs from "node:fs";
import path from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import type { VoiceOptions } from "../../src/main/voice/index.ts";
import type { Reply, Request } from "../../src/main/voice/worker.ts";
import { parsePreferences } from "../../src/shared/preferences.ts";
import { tempDir } from "../helpers.ts";

const electron = vi.hoisted(() => ({ answer: (() => null) as (request: object) => object | Promise<object> | null }));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    ...{ app: { getPath: () => "" }, shell: {}, systemPreferences: {} },
    utilityProcess: {
      fork() {
        const child = new EventEmitter();
        return Object.assign(child, {
          kill: () => child.emit("exit"),
          async postMessage(request: object) {
            const reply = await electron.answer(request);
            if (reply) child.emit("message", reply);
          },
        });
      },
    },
  };
});
const { VoiceDesk } = await import("../../src/main/voice/index.ts");

let options: VoiceOptions;
let asked: Request["kind"][];
let probed: (reply: Reply) => void;
beforeEach(() => {
  const dir = tempDir();
  const model = path.join(dir, "made-up.bin");
  fs.writeFileSync(model, "");
  asked = [];
  electron.answer = (given) => {
    const request = given as Request;
    asked.push(request.kind);
    if (request.kind === "probe") {
      return new Promise((resolve) => {
        probed = resolve;
      });
    }
    return request.kind === "end" ? null : { ok: request.kind === "hear" ? "Hello." : null };
  };
  options = {
    ...{ dir, library: dir, nativeDir: null, changed: () => {}, dev: { model } },
    preferences: {
      value: parsePreferences({ voice: { engine: "whisper", model: "tiny" } }),
    } as VoiceOptions["preferences"],
    fetch: () => Promise.reject(new Error("no network here")),
    microphone: { get: () => null, set: () => {} },
  };
});
const second = () => new Float32Array(16_000).fill(0.5);

test("what is said before the computer was looked at is written", async () => {
  const desk = new VoiceDesk(options);
  const begun = desk.begin(1);
  const heard = desk.phrase(1, second());
  await vi.waitFor(() => expect(asked).toEqual(["probe"]));
  probed({ ok: { cores: 4, card: 0 } });
  expect(await begun).toBeNull();
  expect(await heard).toEqual({ text: "Hello.", slow: false });
  desk.dispose();
});

test("a take given up while it begins is not decoded, and neither is one whose page is gone", async () => {
  const desk = new VoiceDesk(options);
  void desk.begin(1);
  const samples = second();
  const heard = desk.phrase(1, samples);
  await vi.waitFor(() => expect(asked).toEqual(["probe"]));
  desk.leave();
  probed({ ok: { cores: 4, card: 0 } });
  expect(await heard).toEqual({ text: "", slow: false });
  expect(samples.every((sample) => sample === 0)).toBe(true);
  expect(asked).not.toContain("hear");
  // Nothing holds the model any more.
  expect(await desk.deleteModel("tiny")).toBe(true);
  desk.dispose();
});
