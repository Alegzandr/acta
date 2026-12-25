/** Undo and redo of what the app did, for as long as it runs. */
import type { AppContext } from "./context.ts";
import { call } from "./data.ts";
import { saveError } from "./disk-reason.ts";
import { type Change, History } from "./history.ts";

export type { Change };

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
    if ("error" in result) return toast(saveError(t, result.error), "error");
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
