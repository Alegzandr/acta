/**
 * The colours of a whole file, line by line. A comment or a string may start
 * far above the line on screen, so a file is read whole, away from the page
 * (colour-worker.ts), and each line finds its part here.
 */
import { highlight, type Limits, type Role, type Run } from "../markdown/highlight.ts";

/** A text over this has no colours. */
export const COLOUR_MAX = 1024 * 1024;
const FILE: Limits = { lines: 50_000, length: COLOUR_MAX, line: COLOUR_MAX, ms: 3_000 };
/** A line of more runs, of a minified file, draws plain: each run is an element. */
const LINE_RUNS = 500;

const ROLES: Role[] = ["keyword", "string", "constant", "function", "type", "parameter", "comment"];
/** From, to and role of each run, one after the other: it goes from the worker to the page without a copy. */
export type Packed = Uint32Array<ArrayBuffer>;

export async function pack(text: string, language: string): Promise<Packed> {
  const runs = await highlight(text, language, FILE);
  const packed = new Uint32Array(runs.length * 3);
  runs.forEach(({ from, to, role }, i) => {
    packed.set([from, to, ROLES.indexOf(role)], i * 3);
  });
  return packed;
}

/** As lines are given to the page: without `\r`. */
export const plainLines = (text: string) => text.replaceAll("\r\n", "\n");
const NONE: Run[] = [];

export class Colours {
  private readonly text: string;
  private readonly runs: Packed;
  /** Where each line starts, and one past the end. */
  private readonly starts: number[] = [0];
  private places: Map<string, number> | null = null;

  /** `text`: what `plainLines` made. */
  constructor(text: string, runs: Packed) {
    this.text = text;
    this.runs = runs;
    for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) this.starts.push(at + 1);
    this.starts.push(text.length + 1);
  }

  /**
   * The runs of a line as the page shows it, `cut` when it is its start only.
   * The file may have changed since: a line that moved keeps the
   * colours of one that reads the same, and one never seen has none.
   */
  of(row: number, shown: string, cut = false): Run[] {
    const line = shown.endsWith("\r") ? shown.slice(0, -1) : shown;
    if (!line) return NONE;
    if (this.reads(row, line, cut)) return this.at(row, line.length);
    if (!this.places) {
      this.places = new Map();
      for (let i = 0; i < this.starts.length - 1; i++) this.places.set(this.lineAt(i), i);
    }
    const place = this.places.get(line);
    return place === undefined ? NONE : this.at(place, line.length);
  }

  private lineAt(row: number): string {
    return this.text.slice(this.starts[row], (this.starts[row + 1] ?? 0) - 1);
  }

  private reads(row: number, line: string, cut: boolean): boolean {
    const [start, next] = [this.starts[row], this.starts[row + 1]];
    if (start === undefined || next === undefined) return false;
    return (cut || next - 1 - start === line.length) && this.text.startsWith(line, start);
  }

  private at(row: number, length: number): Run[] {
    const start = this.starts[row] ?? 0;
    const end = start + length;
    const { runs } = this;
    let [low, high] = [0, runs.length / 3];
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((runs[middle * 3 + 1] ?? 0) <= start) low = middle + 1;
      else high = middle;
    }
    const found: Run[] = [];
    for (let i = low * 3; i < runs.length && (runs[i] ?? 0) < end; i += 3) {
      if (found.length === LINE_RUNS) return NONE;
      const from = Math.max(0, (runs[i] ?? 0) - start);
      const to = Math.min(length, (runs[i + 1] ?? 0) - start);
      found.push({ from, to, role: ROLES[runs[i + 2] ?? 0] as Role });
    }
    return found;
  }
}
