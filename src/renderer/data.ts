/**
 * Data from the main process. `useQuery` loads a query, and loads it again
 * when the data changes, here or in another process. What is shown stays until
 * the new value arrives, so an agent's write never blanks a page.
 */
import { useEffect, useReducer, useRef, useSyncExternalStore } from "react";
import type { Api, ApiName, queries } from "../core/api.ts";
import type { WireError } from "../core/error.ts";
import type { Result } from "../shared/ipc.ts";

type QueryName = keyof typeof queries;

let revision = 0;
const listeners = new Set<() => void>();

/** Asks again for everything on screen. */
export function reload(): void {
  revision++;
  for (const listener of listeners) listener();
}
window.acta.onChanged(reload);

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const call = <N extends ApiName>(name: N, args: Parameters<Api[N]>[1]) => window.acta.call(name, args);

export interface Query<T> {
  data: T | undefined;
  error: WireError | null;
}

export function useQuery<N extends QueryName>(name: N, args: Parameters<Api[N]>[1]): Query<ReturnType<Api[N]>> {
  type Value = ReturnType<Api[N]>;
  const at = useSyncExternalStore(subscribe, () => revision);
  const key = `${name}:${JSON.stringify(args)}`;
  const held = useRef<{ key: string; query: Query<Value> }>({ key: "", query: { data: undefined, error: null } });
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  // `key` stands for `name` and `args`, whose identity changes at each render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    let stale = false;
    call(name, args).then((result: Result<Value>) => {
      if (stale) return;
      const query = "ok" in result ? { data: result.ok, error: null } : { data: undefined, error: result.error };
      held.current = { key, query };
      redraw();
    });
    return () => {
      stale = true;
    };
  }, [key, at]);

  return held.current.key === key ? held.current.query : { data: undefined, error: null };
}
