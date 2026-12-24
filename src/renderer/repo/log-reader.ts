/** The history of one folder's repository as it is read: page by page, and again when it moved. */
import type { WireError } from "../../core/error.ts";
import { type GraphRow, LaneBuilder } from "../../core/git/graph.ts";
import type { Commit, LogPage, LogQuery } from "../../core/git/log.ts";
import type { RepoState } from "../../core/on-disk.ts";
import { rootPath } from "./history.ts";
import type { Filters } from "./state.ts";

export interface Log {
  /** What it was asked for: another list may be on its way. */
  readonly filters: Filters;
  readonly state: RepoState;
  readonly commits: readonly Commit[];
  readonly rows: readonly GraphRow[];
  readonly more: boolean;
  readonly capped: boolean;
}

type Answer<T> = { ok: T } | { error: WireError };

export interface Source {
  state(): Promise<Answer<RepoState>>;
  page(query: LogQuery, skip: number): Promise<Answer<LogPage>>;
}

/** After these the list says nothing true any more. After the others it stays until it can be read. */
const LASTING = new Set(["not_a_repository", "ENOENT", "branch_not_found"]);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The commits read so far, with where the next page starts and the lanes that wait for it. */
class Pages {
  readonly commits: Commit[] = [];
  readonly rows: GraphRow[] = [];
  readonly #known = new Set<string>();
  readonly #lanes: LaneBuilder;
  /** Found by its hash, it stands first, and again where it is in the history. */
  #first: string | undefined;
  next = 0;
  more = true;
  capped = false;

  constructor(head: string | null) {
    this.#lanes = new LaneBuilder(head);
  }

  /** False when the history moved under the pages: the lanes do not follow each other any more. */
  add(page: LogPage): boolean {
    let follows = page.commits.length > 0 || !page.more;
    if (page.commits.length > page.next - this.next) this.#first = page.commits[0]?.id;
    for (const commit of page.commits) {
      if (this.#known.has(commit.id)) {
        follows &&= commit.id === this.#first;
        continue;
      }
      this.#known.add(commit.id);
      this.commits.push(commit);
      this.rows.push(this.#lanes.push(commit.id, commit.parents));
    }
    this.next = page.next;
    this.more = page.more;
    this.capped = page.capped;
    return follows;
  }
}

export class LogReader {
  log: Log | null = null;
  error: WireError | null = null;
  loading = true;
  moreFailed = false;
  readonly #source: Source;
  readonly #changed: () => void;
  #filters: Filters;
  #pages: Pages | null = null;
  /** The reading under way: an answer to an earlier one is dropped. */
  #run = 0;
  #readingMore = false;

  constructor(source: Source, filters: Filters, changed: () => void) {
    this.#source = source;
    this.#filters = filters;
    this.#changed = changed;
  }

  /** Another history. The list shown stays until its first page. */
  show(filters: Filters): Promise<void> {
    this.#filters = filters;
    return this.reload();
  }

  stop(): void {
    this.#run++;
  }

  #query({ prefix }: RepoState): LogQuery {
    const { select, text, path: named } = this.#filters;
    const path = rootPath(prefix, named);
    return { select, ...(text && { text }), ...(path !== null && { path }) };
  }

  #publish(state: RepoState, pages: Pages): void {
    const { commits, rows, more, capped } = pages;
    this.#pages = pages;
    this.log = { filters: this.#filters, state, commits: [...commits], rows: [...rows], more, capped };
  }

  #fail(error: WireError): void {
    const problem = String(error.data.problem ?? "");
    this.error = error;
    this.loading = false;
    if (LASTING.has(problem) || this.log?.filters !== this.#filters) {
      this.log = null;
      this.#pages = null;
    }
    this.#changed();
  }

  /** At least as many rows as asked for, when there are. */
  async reload(rows = 0): Promise<void> {
    const mine = ++this.#run;
    this.#readingMore = false;
    this.loading = true;
    this.#changed();
    const state = await this.#source.state();
    if (mine !== this.#run) return;
    if ("error" in state) return this.#fail(state.error);
    const pages = new Pages(state.ok.refs.head);
    do {
      const page = await this.#source.page(this.#query(state.ok), pages.next);
      if (mine !== this.#run) return;
      if ("error" in page) return this.#fail(page.error);
      // Moved meanwhile: the refs differ from `state`, so the next look reads it again.
      if (!pages.add(page.ok)) break;
    } while (pages.more && pages.commits.length < rows);
    this.#publish(state.ok, pages);
    this.error = null;
    this.moreFailed = false;
    this.loading = false;
    this.#changed();
  }

  async loadMore(): Promise<void> {
    const pages = this.#pages;
    if (!this.log || !pages?.more || this.#readingMore || this.loading) return;
    this.#readingMore = true;
    const mine = this.#run;
    if (this.moreFailed) {
      this.moreFailed = false;
      this.#changed();
    }
    const page = await this.#source.page(this.#query(this.log.state), pages.next);
    if (mine !== this.#run || !this.log) return;
    this.#readingMore = false;
    if ("error" in page) this.moreFailed = true;
    else if (!pages.add(page.ok)) return this.reload(pages.commits.length);
    // The state may be newer than when the page was asked for.
    else this.#publish(this.log.state, pages);
    this.#changed();
  }

  /** From time to time. `keep`: how far down rows are seen, so that reading the list again leaves them there. */
  async look(keep: () => number): Promise<void> {
    if (this.loading) return;
    const mine = this.#run;
    const now = await this.#source.state();
    if (mine !== this.#run || this.loading) return;
    const { log } = this;
    if ("error" in now) {
      if (same(now.error, this.error)) return;
      if (!log || LASTING.has(String(now.error.data.problem ?? ""))) this.#fail(now.error);
    } else if (!log || !same(now.ok.refs, log.state.refs)) await this.reload(keep());
    else if (now.ok.changed !== null && now.ok.changed !== log.state.changed) {
      this.log = { ...log, state: now.ok };
      this.#changed();
    }
  }
}
