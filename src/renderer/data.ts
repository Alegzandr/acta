/**
 * Data from the main process. `useQuery` loads a query, and loads it again
 * when the data changes, here or in another process. What is shown stays until
 * the new value arrives, so an agent's write never blanks a page.
 */
import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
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

/** Counts the changes of the data: an effect that reads it runs again. */
export const useRevision = () => useSyncExternalStore(subscribe, () => revision);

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

type PagedName = {
  [N in QueryName]: ReturnType<Api[N]> extends { items: unknown[]; total: number } ? N : never;
}[QueryName];
type ItemOf<N extends PagedName> = ReturnType<Api[N]> extends { items: (infer T)[] } ? T : never;

/** The first `pages` pages of a list, in one piece: a page that grows never blanks. */
export function usePaged<N extends PagedName>(
  name: N,
  args: Parameters<Api[N]>[1],
  pages: number,
): Query<{ items: ItemOf<N>[]; total: number }> {
  type Value = { items: ItemOf<N>[]; total: number };
  const at = useSyncExternalStore(subscribe, () => revision);
  const key = `${name}:${JSON.stringify(args)}`;
  const [held, setHeld] = useState<{ key: string; query: Query<Value> }>({
    key: "",
    query: { data: undefined, error: null },
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `name` and `args`, as above
  useEffect(() => {
    let stale = false;
    void (async () => {
      const items: ItemOf<N>[] = [];
      let total = 0;
      for (let page = 0; page < pages; page++) {
        const result = await call(name, { ...args, offset: items.length } as Parameters<Api[N]>[1]);
        if (stale) return;
        if ("error" in result) return setHeld({ key, query: { data: undefined, error: result.error } });
        const got = result.ok as unknown as Value;
        items.push(...got.items);
        total = got.total;
        if (items.length >= total || got.items.length === 0) break;
      }
      setHeld({ key, query: { data: { items, total }, error: null } });
    })();
    return () => {
      stale = true;
    };
  }, [key, at, pages]);
  return held.key === key ? held.query : { data: undefined, error: null };
}
