import { expect, test } from "vitest";
import {
  decibels,
  LEVEL_WINDOW,
  levelOf,
  MAX_PHRASE,
  type SegmentEvent,
  Segmenter,
  SILENCE_STOP,
  samples,
  TAKE_LIMIT,
} from "../../src/renderer/voice/segment.ts";

/** Made up sound, never a recording: tones, silence and noise, at levels in dB. */
class Sound {
  readonly parts: Float32Array[] = [];
  #seed = 0x12345678;

  tone(ms: number, db: number, noise?: number): this {
    const loud = 10 ** (db / 20) * Math.SQRT2;
    return this.#add(ms, (i) => loud * Math.sin((i / 16_000) * 300 * 2 * Math.PI) + (noise ? this.#noise(noise) : 0));
  }
  silence(ms: number): this {
    return this.#add(ms, () => 0);
  }
  noise(ms: number, db: number): this {
    return this.#add(ms, () => this.#noise(db));
  }
  #noise(db: number): number {
    this.#seed ^= this.#seed << 13;
    this.#seed ^= this.#seed >>> 17;
    this.#seed ^= this.#seed << 5;
    return (this.#seed / 2 ** 31) * 10 ** (db / 20) * Math.sqrt(3);
  }
  #add(ms: number, sample: (i: number) => number): this {
    this.parts.push(Float32Array.from({ length: samples(ms) }, (_, i) => sample(i)));
    return this;
  }
  get all(): Float32Array {
    const all = new Float32Array(this.parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of this.parts) {
      all.set(part, at);
      at += part.length;
    }
    return all;
  }
}

function hear(all: Float32Array, piece: number): SegmentEvent[] {
  const events: SegmentEvent[] = [];
  const segmenter = new Segmenter((event) => events.push(event));
  for (let at = 0; at < all.length; at += piece) segmenter.push(all.subarray(at, at + piece));
  segmenter.finish();
  return events;
}
const lengths = (events: SegmentEvent[]) => events.flatMap((event) => ("phrase" in event ? [event.phrase.length] : []));
const burst = () => new Sound().silence(500).tone(1000, -20);

test("a pause of 800 ms makes two phrases, with a margin on each side", () => {
  const heard = lengths(hear(burst().silence(800).tone(1000, -20).silence(1000).all, 480));
  expect(heard).toEqual([samples(1400), samples(1400)]);
});

test("a pause of 400 ms makes one", () => {
  expect(lengths(hear(burst().silence(400).tone(1000, -20).silence(1000).all, 1))).toHaveLength(1);
});

test("the pieces it comes in change nothing", () => {
  const all = new Sound().noise(700, -50).tone(900, -25, -50).noise(700, -50).tone(300, -25, -50).noise(200, -50).all;
  const phrases = lengths(hear(all, 1));
  expect(phrases).toHaveLength(2);
  expect(lengths(hear(all, 4096))).toEqual(phrases);
});

test("speech over noise is found, noise alone is not", () => {
  expect(lengths(hear(new Sound().noise(2000, -40).tone(1000, -20, -40).noise(2000, -40).all, 160))).toHaveLength(1);
  expect(lengths(hear(new Sound().noise(10_000, -40).all, 160))).toEqual([]);
});

test("30 s of speech is cut at 25", () => {
  const [first, second, ...more] = lengths(hear(new Sound().silence(300).tone(30_000, -20).silence(1000).all, 1600));
  expect(first).toBe(MAX_PHRASE);
  expect(second).toBeGreaterThan(samples(4500));
  expect(second).toBeLessThan(samples(5500));
  expect(more).toEqual([]);
});

test("a minute of silence stops the take, counted from the last speech", () => {
  const events: SegmentEvent[] = [];
  const segmenter = new Segmenter((event) => events.push(event));
  const second = new Float32Array(samples(1000));
  let heard = 0;
  while (events.length === 0) {
    segmenter.push(second);
    heard += second.length;
  }
  expect(events).toEqual([{ stop: "silence" }]);
  expect(heard).toBe(SILENCE_STOP);
  expect(hear(new Sound().silence(50_000).tone(1000, -20).silence(50_000).all, 1600)).toHaveLength(1);
});

test("ten minutes stop the take, and what was being said is kept", () => {
  const sound = new Sound().silence(500);
  // Speech every 20 s, then into the limit.
  for (let i = 0; i < 29; i++) sound.tone(2000, -20).silence(18_000);
  sound.tone(2000, -20).silence(16_500).tone(3000, -20);
  const events = hear(sound.all, 16_000);
  expect(events.at(-1)).toEqual({ stop: "limit" });
  expect(events.at(-2)).toHaveProperty("phrase");
  expect(lengths(events)).toHaveLength(31);
  expect(sound.all.length).toBeGreaterThan(TAKE_LIMIT);
});

test("a click is not a phrase", () => {
  expect(hear(new Sound().silence(500).tone(50, -10).silence(1000).all, 160)).toEqual([]);
});

test("finishing gives the open phrase, discarding drops it", () => {
  const all = new Sound().silence(300).tone(800, -20).all;
  expect(lengths(hear(all, all.length))).toEqual([samples(1000)]);
  const events: SegmentEvent[] = [];
  const segmenter = new Segmenter((event) => events.push(event));
  segmenter.push(all);
  segmenter.discard();
  segmenter.finish();
  segmenter.push(all);
  expect(events).toEqual([]);
});

test("the level goes from -60 dB to full scale", () => {
  const at = (db: number) => levelOf(new Sound().tone(50, db).all);
  expect(new Sound().tone(50, -20).all).toHaveLength(LEVEL_WINDOW);
  expect(at(-30)).toBeCloseTo(0.5, 2);
  expect(at(-80)).toBe(0);
  expect(levelOf(new Float32Array(LEVEL_WINDOW))).toBe(0);
  expect(levelOf(new Float32Array(LEVEL_WINDOW).fill(1))).toBe(1);
  expect(decibels(new Float32Array(10))).toBe(-100);
});
