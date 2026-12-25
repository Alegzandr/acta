import { useEffect } from "react";
import type { ViewId } from "../../shared/layout.ts";
import { viewElement } from "./focus.ts";

type Step = (by: 1 | -1) => boolean;
const steps = new Set<Step>();

/** To the next one, or the one before, of the view that has the focus. */
export const stepInstance: Step = (by) => [...steps].some((step) => step(by));

window.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || !["PageUp", "PageDown"].includes(e.key)) return;
  if (stepInstance(e.key === "PageDown" ? 1 : -1)) e.preventDefault();
});

/**
 * Ctrl+PageUp and Ctrl+PageDown go through what the view that has the focus
 * holds of its page. A web page that has the keyboard gives them back
 * (`src/shared/web-keys.ts`).
 */
export function useInstanceKeys(
  own: readonly { key: string }[],
  shown: { key: string } | undefined,
  view: ViewId,
  choose: (key: string) => void,
): void {
  // Each render's keys see what that render holds.
  useEffect(() => {
    const step: Step = (by) => {
      if (!viewElement(view)?.contains(document.activeElement)) return false;
      const at = own.findIndex(({ key }) => key === shown?.key);
      const next = own[(at + by + own.length) % own.length];
      if (next) choose(next.key);
      return next !== undefined;
    };
    steps.add(step);
    return () => void steps.delete(step);
  });
}
