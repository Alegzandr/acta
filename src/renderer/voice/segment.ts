/**
 * Cuts what the microphone hears into phrases (ADR 0014, 5 and 6): loud frames
 * against a noise floor that follows the room. A phrase ends at a pause, or
 * before Whisper's 30 s window is full. The same samples give the same phrases,
 * whatever the pieces they come in. Every buffer is zeroed once used.
 */
export const SAMPLE_RATE = 16_000;
export const samples = (ms: number) => (SAMPLE_RATE / 1000) * ms;

const FRAME = samples(10);
const PAUSE = samples(600);
export const MAX_PHRASE = samples(25_000);
export const SILENCE_STOP = samples(60_000);
export const TAKE_LIMIT = samples(600_000);
/** Kept from before the first loud frame, so that a soft start is not clipped, and after the last one. */
const MARGIN = samples(200);
/** Less than this is a click. */
const MIN_SPEECH = samples(100);
/** The first frames only learn the floor. */
const LEARNING = MARGIN / FRAME;

const OVER_FLOOR_DB = 9;
const QUIETEST_DB = -55;
/** Per frame: a fan is learnt in seconds, 25 s of speech is not taken for one. */
const FLOOR_RISE_DB = 0.01;

export type SegmentEvent = { phrase: Float32Array<ArrayBuffer> } | { stop: "silence" | "limit" };

export function decibels(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  const mean = sum / samples.length;
  return mean > 1e-10 ? 10 * Math.log10(mean) : -100;
}

export class Segmenter {
  readonly #emit: (event: SegmentEvent) => void;
  readonly #frame = new Float32Array(FRAME);
  /** The open phrase, or the last moments before the next one. */
  readonly #heard = new Float32Array(MAX_PHRASE + FRAME);
  #filled = 0;
  #length = 0;
  #open = false;
  /** Loud samples of the open phrase, and quiet ones since the last of them. */
  #speech = 0;
  #quiet = 0;
  #sinceSpeech = 0;
  #total = 0;
  #floor = 0;
  #over = false;

  constructor(emit: (event: SegmentEvent) => void) {
    this.#emit = emit;
  }

  push(heard: Float32Array): void {
    for (let at = 0; at < heard.length && !this.#over; ) {
      const part = heard.subarray(at, at + FRAME - this.#filled);
      this.#frame.set(part, this.#filled);
      this.#filled += part.length;
      at += part.length;
      if (this.#filled === FRAME) this.#frameDone();
    }
  }

  /** The take ends: what was being said comes out. */
  finish(): void {
    if (this.#over) return;
    if (this.#open) this.#keep(this.#frame.subarray(0, this.#filled));
    this.#close();
    this.discard();
  }

  /** Drops what did not come out. */
  discard(): void {
    this.#over = true;
    this.#frame.fill(0);
    this.#heard.fill(0);
  }

  #keep(part: Float32Array): void {
    this.#heard.set(part, this.#length);
    this.#length += part.length;
  }

  #frameDone(): void {
    const db = decibels(this.#frame);
    const learning = this.#total < LEARNING * FRAME;
    const loud = !learning && db > Math.max(this.#floor + OVER_FLOOR_DB, QUIETEST_DB);
    this.#floor = Math.min(db, this.#floor + (learning ? 0 : FLOOR_RISE_DB));
    this.#filled = 0;
    this.#total += FRAME;

    if (loud) {
      this.#open = true;
      this.#keep(this.#frame);
      this.#speech += FRAME;
      this.#quiet = 0;
      this.#sinceSpeech = 0;
    } else {
      this.#quiet += FRAME;
      this.#sinceSpeech += FRAME;
      if (!this.#open) {
        this.#heard.copyWithin(0, this.#length - Math.min(this.#length, MARGIN - FRAME), this.#length);
        this.#length = Math.min(this.#length, MARGIN - FRAME);
        this.#keep(this.#frame);
      } else if (this.#quiet <= MARGIN) this.#keep(this.#frame);
      else if (this.#quiet >= PAUSE) this.#close();
    }
    if (this.#open && this.#length >= MAX_PHRASE) this.#close();
    const stop = this.#total >= TAKE_LIMIT ? "limit" : this.#sinceSpeech >= SILENCE_STOP ? "silence" : null;
    if (!stop) return;
    this.finish();
    this.#emit({ stop });
  }

  #close(): void {
    if (this.#open && this.#speech >= MIN_SPEECH) this.#emit({ phrase: this.#heard.slice(0, this.#length) });
    this.#heard.fill(0, 0, this.#length);
    this.#length = 0;
    this.#open = false;
    this.#speech = 0;
    this.#quiet = 0;
  }
}

/** Of the level bar: 50 ms, from -60 dB to full scale. */
export const LEVEL_WINDOW = samples(50);
export const levelOf = (heard: Float32Array) => Math.min(1, Math.max(0, 1 + decibels(heard) / 60));
