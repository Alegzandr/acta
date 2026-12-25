/**
 * Queries answered as text. A text crosses threads and processes in one copy,
 * where an object is walked at each border: three times from the store to the
 * page. Its tag lets who asks again hear only that nothing changed.
 */
import { hash } from "node:crypto";
import { type ApiName, api, queries } from "./api.ts";
import { toWire } from "./error.ts";
import type { Store } from "./store/store.ts";

export interface Answer {
  /** `{ ok }` or `{ error }`, in JSON. */
  text: string;
  tag: string;
}

/** What holds bytes goes as it is. */
const BYTES = ["files.content", "files.versionContent", "files.thumbnail"] as const satisfies (keyof typeof queries)[];

/** What keeps something in memory for a command of the same process: a thread would keep it for itself. */
const HERE = ["vault.stateOf", "folders.linkIndexFailed"] as const satisfies (keyof typeof queries)[];
/** True for a query that any connection answers the same. */
export const isPure = (name: ApiName): boolean => !(HERE as readonly string[]).includes(name);

/** False for a value that JSON would change. */
type IsText<T> = T extends string | number | boolean | null | undefined
  ? true
  : T extends bigint | Uint8Array | Date | ReadonlyMap<unknown, unknown> | ReadonlySet<unknown>
    ? false
    : { [K in keyof T]-?: IsText<T[K]> }[keyof T];
type NotText = {
  [N in Exclude<keyof typeof queries, (typeof BYTES)[number]>]: false extends IsText<ReturnType<(typeof queries)[N]>>
    ? N
    : never;
}[Exclude<keyof typeof queries, (typeof BYTES)[number]>];
/** A query whose answer holds bytes, a map or a date does not compile until it is in `BYTES`. */
const all: [NotText] extends [never] ? true : NotText = true;

export const isText = (name: ApiName): boolean =>
  all && Object.hasOwn(queries, name) && !(BYTES as readonly string[]).includes(name);

/** Null: the same as the answer of `tag`. `failed` hears of what is not a refusal. */
export function answer(
  store: Store,
  { name, args, tag }: { name: ApiName; args: unknown; tag?: string | undefined },
  failed: (error: unknown) => void,
): Answer | null {
  let text: string;
  try {
    text = JSON.stringify({ ok: (api[name] as (store: Store, args: unknown) => unknown)(store, args) });
  } catch (error) {
    const wire = toWire(error);
    if (wire.code === "internal") failed(error);
    text = JSON.stringify({ error: wire });
  }
  const now = hash("sha1", text, "base64");
  return now === tag ? null : { text, tag: now };
}
