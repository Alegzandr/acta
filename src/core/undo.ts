/**
 * Undo and redo are steps the page keeps: what must still be so for the step
 * to apply, and the commands to run, in one transaction. A record changed
 * since, here or by Claude Code, is left as it is.
 */
import { ActaError, invalid } from "./error.ts";
import type { Store } from "./store/store.ts";

export interface Expect {
  query: string;
  args: unknown;
  /** Compared with the answer: only the fields given, at every depth. */
  is: unknown;
  /** What the answer must not be: "reported at some time" is not at no time. */
  isNot?: unknown;
}

export interface Step {
  expect: Expect[];
  calls: { name: string; args: unknown }[];
}

type Named = Record<string, (store: Store, args: never) => unknown>;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Whether `value` has everything `wanted` says. */
export function matches(value: unknown, wanted: unknown): boolean {
  if (!isObject(wanted)) return value === wanted;
  if (Array.isArray(wanted)) {
    return Array.isArray(value) && value.length === wanted.length && wanted.every((item, i) => matches(value[i], item));
  }
  return isObject(value) && Object.entries(wanted).every(([key, item]) => matches(value[key], item));
}

const GONE = new Set(["not_found", "parent_deleted", "contact_in_use", "out_of_scope", "invalid"]);

/** False, and nothing written, when what the step speaks of changed since. */
export function applyStep(store: Store, step: Step, queries: Named, commands: Named): boolean {
  const run = (from: Named, name: string, args: unknown) => {
    if (!Object.hasOwn(from, name)) throw invalid("a step names something that is not there");
    return (from[name] as (store: Store, args: unknown) => unknown)(store, args);
  };
  for (const { name } of step.calls) {
    if (!Object.hasOwn(commands, name)) throw invalid("a step names something that is not there");
  }
  const changed = new Error("changed since");
  try {
    store.write(() => {
      for (const { query, args, is, isNot } of step.expect) {
        const now = run(queries, query, args);
        if (!matches(now, is) || (isNot !== undefined && matches(now, isNot))) throw changed;
      }
      for (const { name, args } of step.calls) run(commands, name, args);
    });
    return true;
  } catch (error) {
    if (error === changed || (error instanceof ActaError && GONE.has(error.code))) return false;
    throw error;
  }
}
