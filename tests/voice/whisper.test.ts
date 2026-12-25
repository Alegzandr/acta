/**
 * The engine against whisper.cpp's released library, once `node scripts/whisper.mjs`
 * brought it. The model is the project's own test one: its weights are made up, so
 * only what surrounds its words is checked, unless ACTA_VOICE_MODEL names a real one.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { cardMemory, VAD_FILE, Whisper } from "../../src/main/voice/whisper.ts";
import { tempDir } from "../helpers.ts";

const channel = { win32: "win-x64", darwin: `osx-${process.arch}`, linux: "linux-x64" }[process.platform as string];
const dir = path.join(import.meta.dirname, "../../.cache/whisper", channel ?? "");
const has = fs.existsSync(path.join(dir, VAD_FILE));
/** The first use of the library takes 15 to 20 s on CI's Macs. The app gives it as long: `LOAD_MS` of the engine. */
const FIRST_LOAD_MS = 60_000;
const hum = Float32Array.from({ length: 16_000 }, (_, i) => 0.1 * Math.sin((i / 16_000) * 300 * 2 * Math.PI));

test.skipIf(!has)(
  "a file that is not a model is refused, and there is no card without its library",
  () => {
    const file = path.join(tempDir(), "model.bin");
    fs.writeFileSync(file, "not a model");
    expect(() => new Whisper({ dir, model: file, threads: 1, gpu: false })).toThrow("model");
    expect(cardMemory(tempDir())).toBe(0);
  },
  FIRST_LOAD_MS,
);

const speech = () => {
  const wav = fs.readFileSync(path.join(dir, "test-speech.wav"));
  return Float32Array.from({ length: (wav.length - 44) / 2 }, (_, i) => wav.readInt16LE(44 + i * 2) / 32_768);
};

test.skipIf(!has)("speech is decoded, and what is not speech never is", () => {
  const model = process.env.ACTA_VOICE_MODEL ?? path.join(dir, "test-model.bin");
  const whisper = new Whisper({ dir, model, threads: 4, gpu: false });
  for (const language of ["detect", "en", "fr"] as const) {
    whisper.start(language);
    expect(whisper.hear(hum)).toBe("");
    expect(whisper.hear(new Float32Array(16_000))).toBe("");
    const text = whisper.hear(speech());
    expect(typeof text).toBe("string");
    if (process.env.ACTA_VOICE_MODEL && language !== "fr") expect(text).toMatch(/ask not what your country can do/i);
  }
  whisper.end();
  expect(whisper.hear(speech())).toBe("");
  whisper.close();
});
