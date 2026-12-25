/** Moments of the launch, read by `npm run perf`: each is marked once, when it is first drawn. */
import { useLayoutEffect } from "react";

const marked = new Set<string>();

function mark(name: string): void {
  if (marked.has(name)) return;
  marked.add(name);
  // The next frame starts once this one is drawn.
  requestAnimationFrame(() => requestAnimationFrame(() => performance.mark(`acta:${name}`)));
}

export function useMark(name: "tree" | "page", drawn: boolean): void {
  useLayoutEffect(() => {
    if (drawn) mark(name);
  }, [name, drawn]);
}
