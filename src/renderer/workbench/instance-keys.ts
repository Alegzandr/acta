import { useEffect } from "react";
import type { ViewId } from "../../shared/layout.ts";
import { viewElement } from "./focus.ts";

/** Ctrl+PageUp and Ctrl+PageDown go through what the view that has the focus holds of its page. */
export function useInstanceKeys(
  own: readonly { key: string }[],
  shown: { key: string } | undefined,
  view: ViewId,
  choose: (key: string) => void,
): void {
  const onKey = (e: KeyboardEvent) => {
    if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey || !["PageUp", "PageDown"].includes(e.key)) return;
    if (!viewElement(view)?.contains(document.activeElement)) return;
    const at = own.findIndex(({ key }) => key === shown?.key);
    const next = own[(at + (e.key === "PageDown" ? 1 : -1) + own.length) % own.length];
    if (!next) return;
    e.preventDefault();
    choose(next.key);
  };
  // Each render's keys see what that render holds.
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}
