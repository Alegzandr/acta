/**
 * The arguments of the tools (ADR 0005, section 3), as a schema and as a type.
 * The descriptions are what the model reads at the start of each session:
 * short, and tuned. Change none without measuring.
 */
import { invalid } from "../error.ts";

export interface Field<T> {
  schema: object;
  required?: boolean;
  read(value: unknown, name: string): T;
}
type Shape = Record<string, Field<unknown>>;

export type Value<F> = F extends Field<infer T> ? T : never;
type RequiredKeys<S extends Shape> = { [K in keyof S]: S[K] extends { required: true } ? K : never }[keyof S];
export type ArgsOf<S extends Shape> = { [K in RequiredKeys<S>]: Value<S[K]> } & {
  [K in Exclude<keyof S, RequiredKeys<S>>]?: Value<S[K]> | undefined;
};

const field =
  <T>(type: string, wanted: string, is: (value: unknown) => value is T) =>
  (description?: string): Field<T> => ({
    schema: { ...(description && { description }), type },
    read(value, name) {
      if (!is(value)) throw invalid(`${name} must be ${wanted}`);
      return value;
    },
  });

export const text = field("string", "text", (v) => typeof v === "string");
export const int = field("integer", "a whole number", (v): v is number => Number.isSafeInteger(v));
export const flag = field("boolean", "true or false", (v) => typeof v === "boolean");

/** One of `values`. */
export const choice = <const T extends string>(values: readonly T[], description?: string): Field<T> => ({
  schema: { ...(description && { description }), type: "string", enum: values },
  read(value, name) {
    const found = values.find((v) => v === value);
    if (!found) throw invalid(`${name} must be one of ${values.join(", ")}`);
    return found;
  },
});

/** Text that models also send as a number: `3`, `3.1`. */
const outlineNumber = (description?: string): Field<string> => ({
  ...text(description),
  read: (value, name) => text().read(typeof value === "number" ? String(value) : value, name),
});

const list = <T>(items: Field<T>, description?: string): Field<T[]> => ({
  schema: { ...(description && { description }), type: "array", items: items.schema },
  read(value, name) {
    if (!Array.isArray(value)) throw invalid(`${name} must be a list`);
    return value.map((item, i) => items.read(item, `${name}[${i + 1}]`));
  },
});

/** Texts by name. */
export const texts = (description?: string): Field<Record<string, string>> => ({
  schema: { ...(description && { description }), type: "object", additionalProperties: { type: "string" } },
  read(value, name) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(`${name} must be an object`);
    const wrong = Object.entries(value).find(([, one]) => typeof one !== "string");
    if (wrong) throw invalid(`${name}.${wrong[0].slice(0, 40)} must be text`);
    return value as Record<string, string>;
  },
});

export const required = <T>(of: Field<T>) => ({ ...of, required: true as const });

/** Unknown names are ignored, and null is the same as absent. */
export function object<S extends Shape>(shape: S): Field<ArgsOf<S>> {
  const names = Object.keys(shape).filter((name) => shape[name]?.required);
  return {
    schema: {
      type: "object",
      properties: Object.fromEntries(Object.entries(shape).map(([name, { schema }]) => [name, schema])),
      ...(names.length > 0 && { required: names }),
    },
    read(value, name) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw invalid(`${name || "the arguments"} must be an object`);
      }
      const given = value as Record<string, unknown>;
      const read = Object.entries(shape).flatMap(([key, of]) => {
        const at = name ? `${name}.${key}` : key;
        const found = Object.hasOwn(given, key) ? given[key] : undefined;
        if (found !== undefined && found !== null) return [[key, of.read(found, at)]];
        if (of.required) throw invalid(`${at} is required`);
        return [];
      });
      return Object.fromEntries(read) as ArgsOf<S>;
    },
  };
}

const createItem = object({
  kind: required(text("topic, epic, note, entry, question or contact.")),
  title: text("Or note text, question, name."),
  description: text("Default with from_notes: their text."),
  epic: text("E-n, or @k: item k of this call."),
  topic: text("T-n, for entry."),
  from_notes: list(text(), "N-ids filed into this item."),
  due: text("YYYY-MM-DD."),
  priority: text("critical, high, medium, low."),
  asked_to: text("C-n, name or @k."),
  owner: text("T-n, E-n or P-n."),
  report_to: text("C-n, name or @k."),
  level: text("all, P-n or E-n."),
});

export const ARGS = {
  brief: object({ id: text("Default: the focus."), focus: flag() }),
  entries: object({
    topic: text("Default: the focus."),
    type: text("progress, decision or discussion."),
    before: int("Older than this entry number."),
    limit: int("Default 5, max 20."),
    id: text("T-42#14."),
  }),
  log: object({
    type: required(text("progress, decision or discussion.")),
    text: required(text("Max 1500 chars.")),
    state: text("True now, and next; max 600 chars."),
    status: text("draft, planned, active, blocked, done or dropped."),
    topic: text("Default: the focus."),
  }),
  update: object({
    id: required(text("T, E, N, Q or C-n; P-n for due only.")),
    title: text(),
    description: text(),
    state: text(),
    status: text("As log; N: open, dismissed; Q: open, answered, dropped."),
    epic: text("E-n or none."),
    due: text('YYYY-MM-DD, or "" to clear.'),
    priority: text("T: as create, or none."),
    asked_to: text("Q: C-n or name."),
    answer: text("Q, or N that answers one."),
    log_decision: flag("Q or N: also log as a decision."),
    report_to: text("C-n or name."),
    reported: flag("The user said so."),
    level: text("C: all, P-n or E-n."),
  }),
  find: object({
    query: text(),
    kind: text("topic, epic, note, entry, question or contact."),
    status: text("A status, or open (default), closed, all."),
    epic: text(),
    person: text("C-n or name."),
    due: text("overdue or week."),
    limit: int("Default 8, max 20."),
    cursor: int(),
  }),
  create: object({ items: list(createItem), dismiss: list(text(), "N-ids to close unfiled.") }),
  fill: object({ outline: text("Dry run."), confirm: text("Its code."), batch: text("I-n, to continue.") }),
  kb: object({ query: text(), kind: text(), id: text("Default: the focus."), cursor: int() }),
  kbRead: object({
    id: required(text("K-n.")),
    section: outlineNumber("Outline number: 3, 3.1."),
    lines: text("e.g. 40-80."),
  }),
  kbWrite: object({
    id: text("K-n to edit; omit to create."),
    rev: int("The revision read."),
    op: text("replace_body, replace_section, append_section, verify or retire (text: why)."),
    kind: text("document or memory."),
    title: text(),
    summary: text("What it answers; max 120 chars."),
    text: text("Markdown; memory max 800."),
    level: text("topic (default), epic, project or branch."),
    owner: text("Instead of level."),
    section: outlineNumber(),
    heading: text(),
    supersedes: text("K ids it replaces."),
    refs: text("Max 3: T-12#14, Q-3, R-2, commit:sha, a path."),
  }),
  attachment: object({
    id: required(text()),
    lines: text("Text: 40-80."),
    pages: text("PDF: 3-5."),
    size: text("Image: full."),
  }),
  transcript: object({
    id: text("R-n to read; T-n, E-n or P-n to list."),
    lines: text("e.g. 1-150."),
    processed: text('Mark id processed: ids filed from it (T-12#14, Q-3), or "".'),
  }),
  // The skill says the rest: each word here is read in every session.
  message: object({
    id: text("M-n; alone: reads it."),
    to: text(),
    subject: text(),
    text: text(),
    by: text("mail or teams."),
    on: text("T-n, E-n or P-n."),
  }),
  hook: object({
    /** `clear`, `compact` or `subagent` are briefings; `prompt`, `tool`, `waiting`, `stop` or `end` the session's presence. */
    event: required(text()),
    session: text(),
    agent: text(),
    /** The name of the tool, or the reason of the end. */
    detail: text(),
  }),
};

export type Args = { [K in keyof typeof ARGS]: Value<(typeof ARGS)[K]> };
export type CreateItem = Value<typeof createItem>;
