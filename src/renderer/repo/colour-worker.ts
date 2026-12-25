/** Colours files away from the page: one of 1 MB takes most of a second. */
import { pack } from "./colour-lines.ts";

export interface Asked {
  id: number;
  text: string;
  language: string;
}
export interface Coloured {
  id: number;
  runs: Uint32Array<ArrayBuffer>;
}

const page = self as unknown as {
  onmessage: (event: MessageEvent<Asked>) => void;
  postMessage(message: Coloured, transfer: Transferable[]): void;
};

// One after the other: they share the highlighter's clock.
let last: Promise<unknown> = Promise.resolve();
page.onmessage = ({ data: { id, text, language } }) => {
  last = last.then(async () => {
    const runs = await pack(text, language).catch(() => new Uint32Array(0));
    page.postMessage({ id, runs }, [runs.buffer]);
  });
};
