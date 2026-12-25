import { beforeEach, expect, test } from "vitest";
import { Dictation, type Field } from "../../src/renderer/voice/dictation.ts";
import type { Listener, Microphone } from "../../src/renderer/voice/microphone.ts";
import type { EngineFailure, Heard } from "../../src/shared/voice.ts";

const tick = () => new Promise((resolve) => setTimeout(resolve));

class Text implements Field {
  text = "";
  over = 0;
  place() {
    return {
      write: (phrase: string) => {
        this.text += phrase;
      },
      end: () => {
        this.over++;
      },
    };
  }
  focus() {}
}

let now: number;
let allowed: boolean;
let opens: "blocked" | "no_device" | "wait" | null;
let open: (() => void) | null;
let started: EngineFailure | null | "rejected";
let deaf: boolean;
let microphones: (Listener & { closed: "finished" | "discarded" | null; last: Float32Array | null })[];
let phrases: { take: number; answer(heard: Heard): void }[];
let ended: number[];
let dictation: Dictation;
let one: Text;
let two: Text;

beforeEach(() => {
  now = 1_000;
  allowed = true;
  opens = null;
  open = null;
  started = null;
  deaf = false;
  microphones = [];
  phrases = [];
  ended = [];
  one = new Text();
  two = new Text();
  dictation = new Dictation({
    engine: {
      allowed: async () => allowed,
      begin: async () => {
        if (started === "rejected") throw new Error("gone");
        return started;
      },
      phrase: (take) =>
        deaf ? Promise.reject(new Error("gone")) : new Promise((answer) => phrases.push({ take, answer })),
      end: (take) => void ended.push(take),
    },
    open: async (_device, listener) => {
      if (opens === "wait") {
        await new Promise<void>((resolve) => {
          open = resolve;
        });
      }
      if (opens && opens !== "wait") throw opens;
      const made: (typeof microphones)[number] = { ...listener, closed: null, last: null };
      microphones.push(made);
      const microphone: Microphone = {
        async finish() {
          made.closed = "finished";
          if (made.last) made.phrase(made.last);
        },
        discard() {
          made.closed = "discarded";
        },
      };
      return microphone;
    },
    device: () => null,
    now: () => now,
  });
});

const sound = () => new Float32Array(10).fill(0.5);
const say = (text: string, slow = false): Heard => ({ text, slow });
const answer = async (i: number, heard: Heard) => {
  phrases[i]?.answer(heard);
  await tick();
};
const listen = async (field = one) => {
  dictation.down(field);
  dictation.up();
  await tick();
  return microphones.at(-1) as (typeof microphones)[number];
};
const at = (field = one) => dictation.view(field);

test("phrases are written as they are heard, and the last one after the stop", async () => {
  const microphone = await listen();
  expect(at().phase).toBe("listening");
  const samples = sound();
  microphone.phrase(samples);
  await answer(0, say("One."));
  expect(one.text).toBe("One.");
  expect(samples.every((sample) => sample === 0)).toBe(true);
  microphone.last = sound();
  dictation.stop();
  expect(at().phase).toBe("writing");
  await tick();
  await answer(1, say("Two."));
  expect(one.text).toBe("One.Two.");
  expect(at()).toMatchObject({ phase: "idle", line: null });
  expect([one.over, ended]).toEqual([1, [1]]);
});

test("an answer that comes as the microphone closes does not end the take before its last phrase", async () => {
  const microphone = await listen();
  microphone.phrase(sound());
  microphone.last = sound();
  dictation.stop();
  phrases[0]?.answer(say("One."));
  await tick();
  expect(at().phase).toBe("writing");
  await answer(1, say("Two."));
  expect(one.text).toBe("One.Two.");
});

test("a short press starts and another stops, a long one stops when let go", async () => {
  dictation.down(one);
  // The key repeats while it is held.
  dictation.down(one);
  now += 299;
  dictation.up();
  await tick();
  expect(at().phase).toBe("listening");
  dictation.down(one);
  expect(at().phase).toBe("writing");
  now += 1_000;
  dictation.up();
  await tick();
  expect(at().phase).toBe("idle");
  dictation.down(one);
  await tick();
  now += 300;
  dictation.up();
  expect(at().phase).toBe("writing");
});

test("nothing heard is said, once the take is over", async () => {
  const microphone = await listen();
  microphone.phrase(sound());
  dictation.stop();
  await answer(0, say(""));
  expect(at()).toMatchObject({ phase: "idle", line: "nothing_heard" });
  await listen();
  expect(at().line).toBeNull();
});

test("starting elsewhere stops the first take, whose last words stay with it", async () => {
  const first = await listen(one);
  first.last = sound();
  const second = await listen(two);
  second.phrase(sound());
  expect([at(one).phase, at(two).phase]).toEqual(["writing", "listening"]);
  await answer(1, say("second"));
  await answer(0, say("first"));
  expect([one.text, two.text]).toEqual(["first", "second"]);
  expect([at(one).phase, at(two).phase]).toEqual(["idle", "listening"]);
});

test("Esc gives up what is not written, and only that", async () => {
  const microphone = await listen();
  microphone.phrase(sound());
  await answer(0, say("kept"));
  microphone.phrase(sound());
  const finished = dictation.finish(one);
  expect(dictation.drop(one)).toBe(true);
  await answer(1, say("given up"));
  expect(one.text).toBe("kept");
  expect(at()).toMatchObject({ phase: "idle", line: null });
  expect(await finished).toBe(false);
  expect(dictation.drop(one)).toBe(false);
});

test("a text waits for its last words before it is saved", async () => {
  expect(await dictation.finish(one)).toBe(true);
  const microphone = await listen();
  microphone.last = sound();
  const finished = dictation.finish(one);
  await tick();
  await answer(0, say("last"));
  expect(await finished).toBe(true);
  expect(one.text).toBe("last");
});

test("a failed phrase is skipped, an engine that is gone keeps what is written", async () => {
  const microphone = await listen();
  for (let i = 0; i < 3; i++) microphone.phrase(sound());
  await answer(0, say("one"));
  await answer(1, { error: "failed" });
  expect(at().phase).toBe("listening");
  await answer(2, { error: "engine" });
  expect(one.text).toBe("one");
  expect(at()).toMatchObject({ phase: "idle", line: "engine" });
  expect(microphone.closed).toBe("discarded");
});

test("a model that is not there, a microphone that is refused or missing", async () => {
  started = "model";
  const microphone = await listen();
  expect(at()).toMatchObject({ phase: "idle", line: "model" });
  expect(microphone.closed).toBe("discarded");
  started = null;
  allowed = false;
  await listen();
  expect(at()).toMatchObject({ phase: "idle", line: "blocked" });
  allowed = true;
  opens = "no_device";
  await listen();
  expect(at()).toMatchObject({ phase: "idle", line: "no_device" });
  expect(dictation.running).toBeNull();
});

test("it stops by itself, and says why", async () => {
  for (const why of ["silence", "limit", "device_lost"] as const) {
    const microphone = await listen();
    microphone.phrase(sound());
    microphone.stopped(why);
    expect(at()).toMatchObject({ phase: "writing", line: why });
    await answer(phrases.length - 1, say(why));
    expect(at()).toMatchObject({ phase: "idle", line: why });
  }
  expect(one.text).toBe("silencelimitdevice_lost");
});

test("stopped or given up while the microphone opens", async () => {
  opens = "wait";
  dictation.down(one);
  await tick();
  dictation.stop();
  open?.();
  await tick();
  expect(microphones[0]?.closed).toBe("discarded");
  expect(at()).toMatchObject({ phase: "idle", line: null });
  dictation.up();
  dictation.down(one);
  await tick();
  dictation.drop(one);
  open?.();
  await tick();
  expect(microphones[1]?.closed).toBe("discarded");
  expect(at().phase).toBe("idle");
});

test("slow is said once", async () => {
  const microphone = await listen();
  microphone.phrase(sound());
  await answer(0, say("one", true));
  expect(at().line).toBe("slow");
  dictation.clearLine(one);
  microphone.phrase(sound());
  await answer(1, say("two", true));
  expect(at().line).toBeNull();
});

test("an editor that goes away leaves nothing behind but its last words", async () => {
  const microphone = await listen();
  microphone.last = sound();
  dictation.forget(one);
  await tick();
  await answer(0, say("late"));
  expect(one.text).toBe("late");
  expect(dictation.views.get().size).toBe(0);
});

test("a call that is not answered ends the take as an engine that is gone, and lets the text be saved", async () => {
  started = "rejected";
  await listen();
  expect(at()).toMatchObject({ phase: "idle", line: "engine" });
  started = null;
  const microphone = await listen();
  microphone.phrase(sound());
  deaf = true;
  microphone.last = sound();
  expect(await dictation.finish(one)).toBe(false);
  expect(at()).toMatchObject({ phase: "idle", line: "engine" });
  expect(microphone.last.every((sample) => sample === 0)).toBe(true);
  expect(await dictation.finish(one)).toBe(true);
});
