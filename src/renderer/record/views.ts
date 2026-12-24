/** What each list page shows, kept while the app runs: a page left and opened again is as it was. */
import { useCallback, useState } from "react";

const views = new Map<string, unknown>();

export function useView<T extends object>(key: string, fresh: T): [T, (patch: Partial<T>) => void] {
  const [view, setView] = useState<T>(() => (views.get(key) as T | undefined) ?? fresh);
  const change = useCallback(
    (patch: Partial<T>) =>
      setView((now) => {
        const next = { ...now, ...patch };
        views.set(key, next);
        return next;
      }),
    [key],
  );
  return [view, change];
}

/** Sets what a page will show, before going to it. */
export const presetView = <T extends object>(key: string, view: T): void => void views.set(key, view);
