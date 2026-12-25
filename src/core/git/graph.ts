/**
 * The lanes of the commit graph (docs/design/components-repo.md 5.R.6), row by
 * row from commits in topological order: its state is the lanes that still wait
 * for a commit, so each page continues the last one.
 */

/** A lane passes the row, comes from its top edge into the node, or leaves the node for its bottom edge. */
export interface GraphLine {
  part: "through" | "in" | "out";
  lane: number;
  /** Part of HEAD's first-parent chain. */
  mine: boolean;
}

export interface GraphRow {
  lane: number;
  node: "commit" | "merge" | "head";
  mine: boolean;
  lines: GraphLine[];
}

interface Waiting {
  id: string;
  mine: boolean;
}

export class LaneBuilder {
  readonly #lanes: (Waiting | null)[] = [];
  readonly #head: string | null;
  /** The next commit of HEAD's first-parent chain. */
  #chain: string | null;

  constructor(head: string | null) {
    this.#head = head;
    this.#chain = head;
  }

  /** The row of the next commit. */
  push(id: string, parents: readonly string[]): GraphRow {
    const lanes = this.#lanes;
    const waiting = lanes.flatMap((lane, i) => (lane?.id === id ? [i] : []));
    const lane = waiting[0] ?? this.#freeSlot(0);
    const mine = this.#chain === id;
    const lines: GraphLine[] = [];
    for (const i of waiting) {
      lines.push({ part: "in", lane: i, mine: lanes[i]?.mine ?? false });
      lanes[i] = null;
    }
    for (const [i, other] of lanes.entries()) if (other) lines.push({ part: "through", lane: i, mine: other.mine });
    if (mine) this.#chain = parents[0] ?? null;
    for (const [n, parent] of parents.entries()) {
      const onChain = mine && n === 0;
      // A lane that already waits for this parent takes the line; else the first parent keeps the node's lane.
      let target = lanes.findIndex((other) => other?.id === parent);
      const known = lanes[target];
      if (known) known.mine ||= onChain;
      else {
        target = n === 0 ? lane : this.#freeSlot(lane + 1);
        lanes[target] = { id: parent, mine: onChain };
      }
      lines.push({ part: "out", lane: target, mine: onChain });
    }
    while (lanes.length > 0 && !lanes.at(-1)) lanes.pop();
    return { lane, node: this.#head === id ? "head" : parents.length > 1 ? "merge" : "commit", mine, lines };
  }

  /** The first free lane from `from`, made if there is none. */
  #freeSlot(from: number): number {
    while (this.#lanes.length < from) this.#lanes.push(null);
    const free = this.#lanes.findIndex((lane, i) => i >= from && !lane);
    if (free !== -1) return free;
    return this.#lanes.push(null) - 1;
  }
}

/** Lanes a row needs. */
export const lanesOf = (row: GraphRow) => Math.max(row.lane, ...row.lines.map(({ lane }) => lane)) + 1;
