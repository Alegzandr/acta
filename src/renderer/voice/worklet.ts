/** On the audio thread: cuts what the microphone gives into phrases, and says how loud it is. */
import { LEVEL_WINDOW, levelOf, Segmenter } from "./segment.ts";

export type FromWorklet = { phrase: Float32Array } | { stop: "silence" | "limit" } | { level: number } | "done";
/** `finish`: what was being said comes first. Both are answered by "done". */
export type ToWorklet = "finish" | "discard";
export interface WorkletOptions {
  /** For the level alone: nothing is kept. */
  levelOnly: boolean;
}

// What an audio worklet has and TypeScript's page library does not say.
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: unknown): void;

class Ear extends AudioWorkletProcessor {
  readonly #segmenter: Segmenter | null;
  readonly #window = new Float32Array(LEVEL_WINDOW);
  #filled = 0;
  #over = false;

  constructor({ processorOptions }: { processorOptions: WorkletOptions }) {
    super();
    const say = (message: FromWorklet, transfer: Transferable[] = []) => this.port.postMessage(message, transfer);
    this.#segmenter = processorOptions.levelOnly
      ? null
      : new Segmenter((event) => say(event, "phrase" in event ? [event.phrase.buffer] : []));
    this.port.onmessage = ({ data }: MessageEvent<ToWorklet>) => {
      this.#segmenter?.[data]();
      this.#window.fill(0);
      this.#over = true;
      say("done");
    };
  }

  process([input]: Float32Array[][]): boolean {
    const heard = input?.[0];
    if (this.#over) return false;
    if (!heard) return true;
    this.#segmenter?.push(heard);
    for (let at = 0; at < heard.length; ) {
      const part = heard.subarray(at, at + LEVEL_WINDOW - this.#filled);
      this.#window.set(part, this.#filled);
      this.#filled += part.length;
      at += part.length;
      if (this.#filled < LEVEL_WINDOW) continue;
      this.port.postMessage({ level: levelOf(this.#window) } satisfies FromWorklet);
      this.#filled = 0;
    }
    return true;
  }
}
registerProcessor("ear", Ear);
