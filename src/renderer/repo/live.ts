import { useEffect, useRef } from "react";

const seen = () => document.visibilityState === "visible" && document.hasFocus();

/**
 * Runs `action` every `ms` while the window is seen and has the focus, and at
 * once when it gets it back. At rest there is no timer. One run ends before
 * the next is planned.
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
    const plan = () => {
      window.clearTimeout(timer);
      if (!gone && seen()) timer = window.setTimeout(run, ms);
    };
    const run = async () => {
      window.clearTimeout(timer);
      if (running || gone || !seen()) return;
      running = true;
      try {
        await latest.current();
      } finally {
        running = false;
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
