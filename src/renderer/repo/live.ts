import { useEffect, useRef } from "react";

const seen = () => document.visibilityState === "visible" && document.hasFocus();

/**
 * Runs `action` every `ms` while the window is seen and has the focus, and at
 * once when it gets it back. At rest there is no timer. One run ends before
 * the next is planned, and one that takes long is run less often.
 */
export function useLive(ms: number, action: () => unknown): void {
  const latest = useRef(action);
  useEffect(() => {
    latest.current = action;
  });
  useEffect(() => {
    let timer: number | undefined;
    let running = false;
    let gone = false;
    let took = 0;
    const plan = () => {
      window.clearTimeout(timer);
      if (!gone && seen()) timer = window.setTimeout(run, Math.max(ms, took * 10));
    };
    const run = async () => {
      window.clearTimeout(timer);
      if (running || gone || !seen()) return;
      running = true;
      const start = performance.now();
      try {
        await latest.current();
      } finally {
        running = false;
        took = performance.now() - start;
        plan();
      }
    };
    plan();
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", run);
    return () => {
      gone = true;
      window.clearTimeout(timer);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", run);
    };
  }, [ms]);
}
