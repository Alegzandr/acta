/** The history of one folder's repository, page by page, and its graph. */
import { useEffect, useRef, useState } from "react";
import type { WireError } from "../../core/error.ts";
import { type GraphRow, LaneBuilder } from "../../core/git/graph.ts";
import type { Commit, LogQuery } from "../../core/git/log.ts";
import type { RepoState } from "../../core/on-disk.ts";
import { call } from "../data.ts";
import { useLive } from "./live.ts";
import type { Filters } from "./state.ts";

const REFS_MS = 5_000;
/** As the core pages. */
const PAGE = 1_000;

export interface Log {
  state: RepoState;
  commits: Commit[];
  rows: GraphRow[];
  more: boolean;
  capped: boolean;
}

/** The path git filters by, from the repository's root: the folder's own history by default. */
export function rootPath(prefix: string, path: string | null): string | null {
  return path === null ? null : [prefix, path].filter(Boolean).join("/") || null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `keep`: how far down rows are seen, so that reading the list again leaves them there. */
export function useLog(folder: number, filters: Filters, keep: () => number) {
  const [log, setLog] = useState<Log | null>(null);
  const [error, setError] = useState<WireError | null>(null);
  const [loading, setLoading] = useState(true);
  const [moreFailed, setMoreFailed] = useState(false);
  const run = useRef(0);
  const more = useRef(false);
  const builder = useRef(new LaneBuilder(null));

  function queryOf(state: RepoState): LogQuery {
    const { select, text } = filters;
    const path = rootPath(state.prefix, filters.path);
    return { select, ...(text && { text }), ...(path !== null && { path }) };
  }

  async function reload(rows = 0): Promise<void> {
    const mine = ++run.current;
    more.current = false;
    setLoading(true);
    const fail = (why: WireError) => {
      setError(why);
      setLog(null);
      setLoading(false);
    };
    const state = await call("git.state", { folder });
    if (mine !== run.current) return;
    if ("error" in state) return fail(state.error);
    const next: Log = { state: state.ok, commits: [], rows: [], more: true, capped: false };
    const lanes = new LaneBuilder(state.ok.refs.head);
    do {
      const page = await call("git.log", { folder, query: queryOf(state.ok), skip: next.commits.length });
      if (mine !== run.current) return;
      if ("error" in page) return fail(page.error);
      add(next, lanes, page.ok);
    } while (next.more && next.commits.length < rows);
    builder.current = lanes;
    setLog(next);
    setError(null);
    setMoreFailed(false);
    setLoading(false);
  }

  async function loadMore(): Promise<void> {
    if (!log?.more || more.current || loading) return;
    more.current = true;
    setMoreFailed(false);
    const mine = run.current;
    // A commit found by its hash stands before the first page without being one of its rows.
    const skip = Math.floor(log.commits.length / PAGE) * PAGE;
    const page = await call("git.log", { folder, query: queryOf(log.state), skip });
    if (mine !== run.current) return;
    more.current = false;
    if ("error" in page) return setMoreFailed(true);
    const next = { ...log, commits: [...log.commits], rows: [...log.rows] };
    add(next, builder.current, page.ok);
    setLog(next);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when what is asked for changes
  useEffect(() => {
    void reload();
    return () => {
      run.current++;
    };
  }, [folder, filters]);

  useLive(REFS_MS, async () => {
    if (loading) return;
    const mine = run.current;
    const now = await call("git.state", { folder });
    if (mine !== run.current) return;
    if ("error" in now || !log) {
      const problem = "error" in now ? now.error : null;
      if (!same(problem, error)) await reload();
    } else if (!same(now.ok.refs, log.state.refs)) await reload(keep());
    else if (now.ok.changed !== null && now.ok.changed !== log.state.changed) setLog({ ...log, state: now.ok });
  });

  return { log, error, loading, moreFailed, loadMore, reload };
}

function add(log: Log, lanes: LaneBuilder, page: { commits: Commit[]; more: boolean; capped: boolean }): void {
  // The history may have moved between two pages: a commit is listed once.
  const known = new Set(log.commits.slice(-PAGE).map(({ id }) => id));
  for (const commit of page.commits) {
    if (known.has(commit.id)) continue;
    log.commits.push(commit);
    log.rows.push(lanes.push(commit.id, commit.parents));
  }
  log.more = page.more;
  log.capped = page.capped;
}
