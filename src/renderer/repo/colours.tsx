/** The colours of the file and of the diff on screen: they come after the text, and never hold it back. */
import { memo, type ReactNode, useEffect, useState } from "react";
import type { DiffLine } from "../../core/git/repo.ts";
import type { FileDiff } from "../../core/on-disk.ts";
import type { DiffRoute } from "../../shared/route.ts";
import { call } from "../data.ts";
import { languageOfFile } from "../markdown/highlight.ts";
import { COLOUR_MAX, Colours, plainLines } from "./colour-lines.ts";
import type { Asked, Coloured } from "./colour-worker.ts";

/** The worker goes once it has had nothing to do for this long: it holds some memory. */
const REST_MS = 20_000;
/** One expression may take forever on some text, which only the end of the worker stops. */
const STUCK_MS = 10_000;

let worker: Worker | null = null;
let timer = 0;
let count = 0;
const waiting = new Map<number, (runs: Coloured["runs"] | null) => void>();

function stop(): void {
  window.clearTimeout(timer);
  worker?.terminate();
  worker = null;
  for (const answer of waiting.values()) answer(null);
  waiting.clear();
}

function watch(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(stop, waiting.size > 0 ? STUCK_MS : REST_MS);
}

function start(): Worker {
  const made = new Worker(new URL("./colour-worker.ts", import.meta.url), { type: "module" });
  made.onmessage = ({ data: { id, runs } }: MessageEvent<Coloured>) => {
    waiting.get(id)?.(runs);
    waiting.delete(id);
    watch();
  };
  made.onerror = stop;
  return made;
}

/** Null for a text that draws plain. */
async function coloursOf(text: string | null, language: string): Promise<Colours | null> {
  if (!text) return null;
  const plain = plainLines(text);
  worker ??= start();
  const id = ++count;
  const runs = await new Promise<Coloured["runs"] | null>((answer) => {
    waiting.set(id, answer);
    worker?.postMessage({ id, text: plain, language } satisfies Asked);
    // Only an answer gives more time: a file that keeps changing would hold a stuck worker forever.
    if (waiting.size === 1) watch();
  });
  return runs && runs.length > 0 ? new Colours(plain, runs) : null;
}

/** Those of the last text read stay until the next are there. */
export function useFileColours(folder: number, path: string, generation: number, size: number): Colours | null {
  const [colours, setColours] = useState<{ path: string; of: Colours | null } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: again when the file is another, or changed
  useEffect(() => {
    const language = languageOfFile(path);
    if (!language || size > COLOUR_MAX) return setColours(null);
    let stale = false;
    void (async () => {
      const result = await call("files.text", { folder, path, max: COLOUR_MAX });
      if (stale || !("ok" in result)) return;
      const of = await coloursOf(result.ok, language);
      if (!stale) setColours({ path, of });
    })();
    return () => {
      stale = true;
    };
  }, [folder, path, generation, size]);
  return colours?.path === path ? colours.of : null;
}

export interface DiffColours {
  before: Colours | null;
  after: Colours | null;
}

/** Each version is read whole: what the diff shows of it may start inside a comment. */
export function useDiffColours(route: DiffRoute, diff: FileDiff | null): DiffColours | null {
  const { folder, commit, file } = route;
  const [colours, setColours] = useState<{ file: DiffRoute["file"]; of: DiffColours } | null>(null);
  useEffect(() => {
    const language = languageOfFile(file.path);
    const lines = diff?.binary ? [] : (diff?.hunks.flatMap((hunk) => hunk.lines) ?? []);
    if (!language || lines.length === 0) return;
    const before = lines.some(({ kind }) => kind === "removed");
    const after = lines.some(({ kind }) => kind !== "removed");
    let stale = false;
    void (async () => {
      const result = await call("git.texts", { folder, commit, file, before, after });
      if (stale || !("ok" in result)) return;
      // A renamed file may have had another ending.
      const was = languageOfFile(file.from ?? file.path) ?? language;
      const of = {
        before: await coloursOf(result.ok.before, was),
        after: await coloursOf(result.ok.after, language),
      };
      if (!stale) setColours({ file, of });
    })();
    return () => {
      stale = true;
    };
  }, [folder, commit, file, diff]);
  return colours?.file === file ? colours.of : null;
}

interface LineTextProps {
  colours: Colours | null;
  row: number;
  text: string;
  cut?: boolean;
}

/** The text of a line, coloured. */
export const LineText = memo(function LineText({ colours, row, text, cut }: LineTextProps): ReactNode {
  const runs = colours?.of(row, text, cut) ?? [];
  if (runs.length === 0) return text;
  const drawn: ReactNode[] = [];
  let at = 0;
  for (const { from, to, role } of runs) {
    if (from > at) drawn.push(text.slice(at, from));
    drawn.push(
      <span key={from} data-k={role}>
        {text.slice(from, to)}
      </span>,
    );
    at = to;
  }
  if (at < text.length) drawn.push(text.slice(at));
  return drawn;
});

export function DiffText({ colours, line }: { colours: DiffColours | null; line: DiffLine }): ReactNode {
  const { kind, before, after, text } = line;
  const removed = kind === "removed";
  const side = (removed ? colours?.before : colours?.after) ?? null;
  return <LineText colours={side} row={((removed ? before : after) ?? 0) - 1} text={text} />;
}
