/** Undo and redo of what the app did, for as long as it runs. */
import type { Step } from "../core/undo.ts";
import type { AppContext } from "./context.ts";
import { call } from "./data.ts";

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

const history = new History();
/** Where the person is: set by the app at each page. */
let here: { app: Pick<AppContext, "t" | "toast">; projectId: number | null } | null = null;
export function undoFrom(app: Pick<AppContext, "t" | "toast">, projectId: number | null): void {
  here = { app, projectId };
}

let running = false;

/** One at a time: a key held down does not apply a step twice. */
async function apply(change: Change, way: "undo" | "redo"): Promise<void> {
  if (running || !here) return;
  const { t, toast } = here.app;
  const step = change[way];
  let applied = true;
  if (typeof step === "function") {
    const answer = step();
    if (answer) {
      running = true;
      const done = await answer.finally(() => {
        running = false;
      });
      if (done === null) return;
      applied = done;
    }
  } else {
    running = true;
    const result = await call("undo.apply", step);
    running = false;
    if ("error" in result) return toast(t("error.save"), "error");
    applied = result.ok;
  }
  history.settle(change, way, applied);
  if (!applied) toast(t(way === "undo" ? "undo.changed" : "redo.changed"));
  else if (way === "undo" && change.undone) toast(change.undone);
}

const last = (way: "undo" | "redo") => here && history.last(way, here.projectId);
const stepOf = (way: "undo" | "redo") => () => {
  const change = last(way);
  if (change) void apply(change, way);
};

export const pushUndo = (change: Change) => history.push(change);
export const undo = stepOf("undo");
export const redo = stepOf("redo");
export const canUndo = () => Boolean(last("undo"));
export const canRedo = () => Boolean(last("redo"));

/** The Undo of a toast: that very change, whatever came after. */
export function undoThis(change: Change): void {
  if (history.has(change)) void apply(change, "undo");
}
