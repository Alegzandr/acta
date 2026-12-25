/** What each list page shows, kept while the app runs: a page left and opened again is as it was. */
import { useCallback } from "react";
import { store } from "../store.ts";

const views = new Map<string, unknown>();

function viewOf<T extends object>(key: string, fresh: T) {
  const kept = (views.get(key) as ReturnType<typeof store<T>> | undefined) ?? store(fresh);
  views.set(key, kept);
  return kept;
}

export function useView<T extends object>(key: string, fresh: T): [T, (patch: Partial<T>) => void] {
  const view = viewOf(key, fresh);
  const change = useCallback((patch: Partial<T>) => view.set({ ...view.get(), ...patch }), [view]);
  return [view.use(), change];
}

/** Sets what a page shows, before going to it or while it is there. */
export const presetView = <T extends object>(key: string, view: T): void => viewOf(key, view).set(view);
