/** Moments of the launch, read by `npm run perf`: each is marked once, when it is first drawn. */
import { useEffect } from "react";

const marked = new Set<string>();

function mark(name: string): void {
  if (marked.has(name)) return;
  marked.add(name);
  // After the frame that shows it.
  requestAnimationFrame(() => setTimeout(() => performance.mark(`acta:${name}`)));
}

export function useMark(name: "tree" | "page", drawn: boolean): void {
  useEffect(() => {
    if (drawn) mark(name);
  }, [name, drawn]);
}
