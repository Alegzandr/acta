/** The changes that can be undone and redone, without the page. */
import type { Step } from "../core/undo.ts";

/**
 * A change of the data, checked against what happened since, or one of the
 * window alone. One that needs what the last way wrote runs its own commands:
 * false when something changed since, null when it failed and said so.
 */
type Way = Step | (() => void) | (() => Promise<boolean | null>);

export interface Change {
  /** Undone from that project's pages; null from everywhere. */
  projectId: number | null;
  undo: Way;
  redo: Way;
  /** Said once undone, when undoing leaves something as it is. */
  undone?: string;
}

const KEPT = 100;

/** Newest last. A project's pages reach its own changes and those of no project. */
export class History {
  #past: Change[] = [];
  #future: Change[] = [];

  push(change: Change): void {
    this.#future = this.#future.filter((one) => !seen(one, change.projectId));
    this.#past.push(change);
    const own = this.#past.filter((one) => one.projectId === change.projectId);
    if (own.length > KEPT) this.#past = this.#past.filter((one) => one !== own[0]);
  }

  last(way: "undo" | "redo", projectId: number | null): Change | undefined {
    return this.#list(way).findLast((one) => seen(one, projectId));
  }

  /** It was applied, or it no longer can be. */
  settle(change: Change, way: "undo" | "redo", applied: boolean): void {
    const from = this.#list(way);
    const at = from.indexOf(change);
    if (at < 0) return;
    from.splice(at, 1);
    if (applied) this.#list(way === "undo" ? "redo" : "undo").push(change);
  }

  has(change: Change): boolean {
    return this.#past.includes(change);
  }

  #list(way: "undo" | "redo"): Change[] {
    return way === "undo" ? this.#past : this.#future;
  }
}

const seen = (change: Change, projectId: number | null) =>
  change.projectId === null || projectId === null || change.projectId === projectId;
