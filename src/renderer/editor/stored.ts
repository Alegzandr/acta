/**
 * The text as it is stored. The editor works on `\n` only: what comes back is
 * the stored text with the changed ranges replaced, and not a byte more.
 */
import type { ChangeSet } from "@codemirror/state";
import { normalise } from "../markdown/document.ts";

export class Stored {
  /** What the editor opens on. */
  readonly text: string;
  private readonly original: string;
  private readonly lead: number;
  /** Where the line ends written `\r\n` are in `text`. */
  private readonly pairs: number[] = [];
  private readonly ending: string;

  constructor(original: string) {
    this.original = original;
    this.text = normalise(original);
    this.lead = original.startsWith("\ufeff") ? 1 : 0;
    let others = 0;
    for (const { 0: ending, index } of original.matchAll(/\r\n?|\n/g)) {
      if (ending === "\r\n") this.pairs.push(index - this.lead - this.pairs.length);
      else others += 1;
    }
    this.ending = this.pairs.length > others ? "\r\n" : "\n";
  }

  /** The stored text after `changes`, which lead from `text` to `edited`. */
  after(changes: ChangeSet, edited: string): string {
    if (edited === this.text) return this.original;
    let out = this.original.slice(0, this.lead);
    let kept = 0;
    let pair = 0;
    const at = (position: number): number => {
      while ((this.pairs[pair] ?? Number.POSITIVE_INFINITY) < position) pair += 1;
      return position + pair + this.lead;
    };
    changes.iterChanges((from, to, _from, _to, inserted) => {
      const start = at(kept);
      out += this.original.slice(start, at(from)) + inserted.toString().replaceAll("\n", this.ending);
      kept = to;
    });
    return out + this.original.slice(at(kept));
  }
}
