/** The commit list as it is read: what happens when the history moves, or git fails, between two answers. */
import { expect, test } from "vitest";
import { LaneBuilder } from "../src/core/git/graph.ts";
import type { Commit, LogPage } from "../src/core/git/log.ts";
import type { RepoState } from "../src/core/on-disk.ts";
import { LogReader, type Source } from "../src/renderer/repo/log-reader.ts";

const PAGE = 10;
const failure = (problem: string) => ({ error: { code: "git" as const, message: problem, data: { problem } } });

/** A straight history, newest first, whose answers wait to be let go when `held`. */
class Fake implements Source {
  ids: string[];
  changed = 0;
  fails: string | null = null;
  named: string | null = null;
  asked: number[] = [];
  held: (() => void)[] | null = null;

  constructor(count: number) {
    this.ids = Array.from({ length: count }, (_, i) => `c${count - i}`);
  }

  commit(id: string): Commit {
    const parent = this.ids[this.ids.indexOf(id) + 1];
    const plain = { author: "Alexandre", committer: "Alexandre", time: 0, refs: [], head: false, subject: id };
    return { ...plain, id, parents: parent ? [parent] : [] };
  }

  #answer<T>(value: T): Promise<{ ok: T } | ReturnType<typeof failure>> {
    const answer = this.fails ? failure(this.fails) : { ok: value };
    if (!this.held) return Promise.resolve(answer);
    return new Promise((resolve) => this.held?.push(() => resolve(answer)));
  }

  state() {
    const head = this.ids[0] ?? null;
    const refs = { head, branch: "main", refs: [], upstreams: {}, shallow: [] };
    return this.#answer<RepoState>({ prefix: "", refs, changed: this.changed });
  }

  page(_: unknown, skip: number) {
    this.asked.push(skip);
    const ids = this.ids.slice(skip, skip + PAGE);
    const next = skip + ids.length;
    const found = skip === 0 && this.named !== null ? [this.named] : [];
    const commits = [...found, ...ids.filter((id) => !found.includes(id))].map((id) => this.commit(id));
    return this.#answer<LogPage>({ commits, next, more: next < this.ids.length, capped: false });
  }
}

const filters = { select: "all" as const, text: "", path: null };
const reader = (source: Fake) => new LogReader(source, filters, () => {});
const ids = (log: LogReader) => log.log?.commits.map(({ id }) => id);

function expectWhole(log: LogReader, source: Fake, count: number) {
  expect(ids(log)).toEqual(source.ids.slice(0, count));
  const lanes = new LaneBuilder(source.ids[0] ?? null);
  expect(log.log?.rows).toEqual(source.ids.slice(0, count).map((id) => lanes.push(id, source.commit(id).parents)));
}

test("pages follow each other, whatever their size", async () => {
  const source = new Fake(25);
  const log = reader(source);
  await log.reload();
  await log.loadMore();
  await log.loadMore();
  await log.loadMore();
  expectWhole(log, source, 25);
  expect(source.asked).toEqual([0, 10, 20]);
});

test("a look that ends after a page does not take the page back", async () => {
  const source = new Fake(25);
  const log = reader(source);
  await log.reload();
  source.changed = 3;
  source.held = [];
  const [looked, read] = [log.look(() => 0), log.loadMore()];
  const [state, page] = source.held;
  page?.();
  await read;
  state?.();
  await looked;
  expect(log.log?.state.changed).toBe(3);
  source.held = null;
  await log.loadMore();
  expectWhole(log, source, 25);
});

test("a commit that lands between two pages reads the list again", async () => {
  const source = new Fake(25);
  const log = reader(source);
  await log.reload();
  source.ids.unshift("new");
  await log.loadMore();
  expectWhole(log, source, 20);
});

test("a commit found by its hash shifts no page", async () => {
  const source = new Fake(25);
  source.named = "c3";
  const log = reader(source);
  await log.reload(25);
  expect(source.asked).toEqual([0, 10, 20]);
  expect(ids(log)).toEqual(["c3", ...source.ids.filter((id) => id !== "c3")]);
});

test("a failure keeps the list, unless there is no history any more", async () => {
  const source = new Fake(5);
  const log = reader(source);
  await log.reload();
  source.fails = "timed_out";
  await log.reload();
  await log.look(() => 0);
  expectWhole(log, source, 5);
  source.fails = "not_a_repository";
  await log.look(() => 0);
  expect(log.log).toBeNull();
  expect(log.error?.data.problem).toBe("not_a_repository");
  source.fails = null;
  await log.look(() => 0);
  expectWhole(log, source, 5);
  // Another history that cannot be read is not shown as this one.
  source.fails = "timed_out";
  await log.show({ ...filters, text: "x" });
  expect(log.log).toBeNull();
});

test("a page that fails is asked again", async () => {
  const source = new Fake(15);
  const log = reader(source);
  await log.reload();
  source.fails = "timed_out";
  await log.loadMore();
  expect(log.moreFailed).toBe(true);
  source.fails = null;
  await log.loadMore();
  expect(log.moreFailed).toBe(false);
  expectWhole(log, source, 15);
});
