/** The history of one folder's repository, kept up to date while it is seen. */
import { useEffect, useReducer, useState } from "react";
import type { LogQuery } from "../../core/git/log.ts";
import { call } from "../data.ts";
import { useLive } from "./live.ts";
import { LogReader } from "./log-reader.ts";
import type { Filters } from "./state.ts";

export type { Log } from "./log-reader.ts";

const REFS_MS = 5_000;

/** `folder` stays the same: another one is another view. `keep`: how far down rows are seen. */
export function useLog(folder: number, filters: Filters, keep: () => number) {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const [reader] = useState(() => {
    const source = {
      state: () => call("git.state", { folder }),
      page: (query: LogQuery, skip: number) => call("git.log", { folder, query, skip }),
    };
    return new LogReader(source, filters, draw);
  });
  useEffect(() => {
    void reader.show(filters);
    return () => reader.stop();
  }, [reader, filters]);
  useLive(REFS_MS, () => reader.look(keep));
  const { log, error, loading, moreFailed } = reader;
  return {
    ...{ log, error, loading, moreFailed },
    loadMore: () => reader.loadMore(),
    reload: (rows?: number) => reader.reload(rows),
  };
}
