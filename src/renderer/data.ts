/**
 * Data from the main process. `useQuery` loads a query, and loads it again
 * when the data changes, here or in another process. What is shown stays until
 * the new value arrives, so an agent's write never blanks a page.
 *
 * One answer for the whole page: components that ask the same thing share one
 * request and one value, whose parts keep their identity while they say the
 * same (`share.ts`). However fast the data changes, a query has one request
 * under way at most, so that a busy agent never makes a queue.
 */
import { useCallback, useRef, useSyncExternalStore } from "react";
import type { Api, ApiName, queries } from "../core/api.ts";
import type { WireError } from "../core/error.ts";
import type { AppInfo, Changed, Reply, Result } from "../shared/ipc.ts";
import { share } from "./share.ts";

type QueryName = keyof typeof queries;

export interface Query<T> {
  data: T | undefined;
  error: WireError | null;
}
const NOTHING: Query<never> = { data: undefined, error: null };

/** Given the tag of the answer held; without a query when that answer still stands. */
type Load = (tag: string | undefined) => Promise<{ query: Query<unknown> | null; tag?: string }>;

/** Answers that nothing shows any more, kept until the data changes. */
const IDLE_MAX = 60;
/** Answers passed over, at most, before a page opens on one that a write has overtaken. */
const PASSED_MAX = 2;
/** Never kept: they can hold a whole file. */
const LARGE: ReadonlySet<QueryName> = new Set<QueryName>([
  ...(["files.content", "files.versionContent", "files.thumbnail", "transcripts.text"] as const),
]);

class Answer {
  readonly name: QueryName;
  query: Query<unknown> = NOTHING;
  readonly #load: Load;
  readonly #listeners = new Set<() => void>();
  /** Counts the changes that concern it, and what the answer and the request under way are of. */
  #wanted = 0;
  #held = -1;
  #asked: number | null = null;
  #tag: string | undefined;
  #passed = 0;
  /** Shown before, by a page that is gone. */
  #left = false;

  constructor(name: QueryName, load: Load) {
    this.name = name;
    this.#load = load;
  }

  /** An answer given before it was asked for. */
  give(query: Query<unknown>, tag?: string): void {
    this.#held = this.#wanted;
    this.query = query;
    this.#tag = tag;
  }

  get shown(): boolean {
    return this.#listeners.size > 0;
  }

  subscribe(listener: () => void): () => void {
    // Shown at once, and asked again: what depends on the day or on the disk changes without a word.
    if (!this.shown && this.#left && this.query !== NOTHING) this.#wanted++;
    this.#listeners.add(listener);
    this.ask();
    return () => {
      this.#listeners.delete(listener);
      this.#left = true;
    };
  }

  /** Loads it unless the answer is there, or on its way. */
  ask(): void {
    if (this.#held === this.#wanted || this.#asked !== null) return;
    this.#asked = this.#wanted;
    void this.#load(this.#tag)
      .then(({ query, tag }) => {
        // A page opens on what is true now, unless the data never rests.
        if (this.#asked !== this.#wanted && this.query === NOTHING && this.#passed++ < PASSED_MAX) return;
        this.#held = this.#asked ?? -1;
        if (!query) return;
        this.#tag = tag;
        this.#show(query);
      })
      .finally(() => {
        const current = this.#asked === this.#wanted;
        this.#asked = null;
        if (!current && this.shown) this.ask();
      });
  }

  changed(): void {
    this.#wanted++;
    if (this.shown) this.ask();
  }

  #show(next: Query<unknown>): void {
    const shared = share(this.query, next);
    if (shared === this.query) return;
    this.query = shared;
    for (const listener of this.#listeners) listener();
  }
}

/** By query and arguments, the last used at the end. */
const answers = new Map<string, Answer>();

function answerTo(key: string, name: QueryName, load: Load): Answer {
  let answer = answers.get(key);
  if (!answer) {
    answer = new Answer(name, load);
    answers.set(key, answer);
  }
  return answer;
}

/** Forgets what nothing shows, but the last `keep` of them. */
function tidy(keep: number): void {
  const idle = [...answers].filter(([, { shown }]) => !shown);
  const small = idle.filter(([, { name }]) => !LARGE.has(name));
  const kept = new Set(small.slice(Math.max(0, small.length - keep)));
  for (const one of idle) if (!kept.has(one)) answers.delete(one[0]);
}

let revision = 0;
const listeners = new Set<() => void>();

/** Asks again for the queries whose names start so. */
function reloadOnly(only: Changed): void {
  for (const [key, answer] of answers) {
    if (!answer.name.startsWith(`${only}.`)) continue;
    if (answer.shown) answer.changed();
    else answers.delete(key);
  }
}
/** Asks again for everything on screen. Without parameters: it is given to buttons as it is. */
export function reload(): void {
  tidy(0);
  for (const answer of answers.values()) answer.changed();
  revision++;
  for (const listener of listeners) listener();
}
window.acta.onChanged((only) => (only ? reloadOnly(only) : reload()));

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Counts the changes of the data: an effect that reads it runs again. */
export const useRevision = () => useSyncExternalStore(subscribe, () => revision);

/** Null: what is asked again did not change. */
function read<T>(reply: Reply<T>): Result<T> | null {
  return reply && "text" in reply ? (JSON.parse(reply.text) as Result<T>) : reply;
}

export const call = async <N extends ApiName>(
  name: N,
  args: Parameters<Api[N]>[1],
): Promise<Result<Awaited<ReturnType<Api[N]>>>> =>
  // Never null without a tag.
  read(await window.acta.call(name, args)) as Result<Awaited<ReturnType<Api[N]>>>;

const queryOf = <T>(result: Result<T>): Query<T> =>
  "ok" in result ? { data: result.ok, error: null } : { data: undefined, error: result.error };

function useAnswer(key: string, name: QueryName, load: Load): Query<unknown> {
  // `key` stands for `name` and `load`, whose identity changes at each render.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  const follow = useCallback(
    (listener: () => void) => {
      const answer = answerTo(key, name, load);
      // Used again: the last to go.
      answers.delete(key);
      answers.set(key, answer);
      const leave = answer.subscribe(listener);
      return () => {
        leave();
        if (!answer.shown) tidy(IDLE_MAX);
      };
    },
    [key],
  );
  return useSyncExternalStore(follow, () => answers.get(key)?.query ?? NOTHING);
}

const keyOf = (name: QueryName, args: unknown) => `${name}:${JSON.stringify(args)}`;
const pageKey = (name: QueryName, args: unknown, pages: number) => `${keyOf(name, args)}:${pages}`;
const ask =
  <N extends QueryName>(name: N, args: Parameters<Api[N]>[1]): Load =>
  async (held) => {
    const reply = await window.acta.call(name, args, held);
    const result = read(reply);
    return { query: result && queryOf(result), ...(reply && "tag" in reply && { tag: reply.tag }) };
  };

export function useQuery<N extends QueryName>(name: N, args: Parameters<Api[N]>[1]): Query<ReturnType<Api[N]>> {
  return useAnswer(keyOf(name, args), name, ask(name, args)) as Query<ReturnType<Api[N]>>;
}

/** What came with the first answer of the main process. */
export function giveFirst(first: AppInfo["first"]): void {
  for (const { name: of, args, paged, answer } of first) {
    const name = of as QueryName;
    const query = queryOf(JSON.parse(answer.text) as Result<unknown>);
    if (!paged) answerTo(keyOf(name, args), name, ask(name, args as never)).give(query, answer.tag);
    // Without its tag: a list that grew has one for each of its pages.
    else answerTo(pageKey(name, args, 1), name, askPages(name as PagedName, args as never, 1)).give(query);
  }
}

/** Has the answer ready for the page about to open. */
export function prefetch<N extends QueryName>(name: N, args: Parameters<Api[N]>[1]): void {
  answerTo(keyOf(name, args), name, ask(name, args)).ask();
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
  const list = keyOf(name, args);
  const query = useAnswer(pageKey(name, args, pages), name, askPages(name, args, pages)) as Query<Value>;
  // While the next page is on its way, those before it stay.
  const held = useRef({ list: "", query });
  if (query !== NOTHING) held.current = { list, query };
  return held.current.list === list ? held.current.query : query;
}

const askPages =
  <N extends PagedName>(name: N, args: Parameters<Api[N]>[1], pages: number): Load =>
  async () => {
    const items: unknown[] = [];
    let total = 0;
    for (let page = 0; page < pages; page++) {
      const result = await call(name, { ...args, offset: items.length } as Parameters<Api[N]>[1]);
      if ("error" in result) return { query: queryOf(result) };
      const got = result.ok as unknown as { items: unknown[]; total: number };
      items.push(...got.items);
      total = got.total;
      if (items.length >= total || got.items.length === 0) break;
    }
    return { query: { data: { items, total }, error: null } };
  };
