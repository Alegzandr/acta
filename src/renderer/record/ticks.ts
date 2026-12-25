/** Ticking a task where its text is read. */
import type { TaskText } from "../../core/store/ticks.ts";
import type { Tick } from "../../core/tasks.ts";
import { act } from "../act.ts";
import { useApp } from "../context.ts";
import { tickChange } from "../steps.ts";

/** What a click on a box of the text `of` does. */
export function useTicks(projectId: number): (of: TaskText) => (tick: Tick) => void {
  const { t, toast } = useApp();
  return (of) => (tick) => {
    void act(
      { t, toast },
      "tasks.tick",
      { of, tick },
      {
        // A second click that came before the box was drawn again asks for what is so.
        change: (done) => (done === "done" ? tickChange(projectId, of, tick) : null),
        done: (done) => (done === "stale" ? t("md.toggle_stale") : null),
      },
    );
  };
}
