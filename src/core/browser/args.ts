/**
 * The ten tools' parameters (ADR 0010, "Tools"): what the MCP server offers
 * and what travels to the app, which reads them again with the same fields.
 */
import { choice, type Field, flag, int, object, required, text, type Value } from "../agent/args.ts";
import { invalid } from "../error.ts";

export const KEYS = [
  ...["Enter", "Tab", "Escape", "Backspace", "Delete"],
  ...["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"],
] as const;
export type Key = (typeof KEYS)[number];

/** Checked on both sides, with the limit in the refusal. */
export const atMost = (max: number, of: Field<string>): Field<string> => ({
  ...of,
  read(value, name) {
    const given = of.read(value, name);
    if (given.length > max) throw invalid(`refused: ${name} is ${given.length} chars, at most ${max}`);
    return given;
  },
});
const URL_MAX = 2_048;
const REF_MAX = 24;
const QUERY_MAX = 200;
export const TEXT_MAX = 2_000;
export const MESSAGE_MAX = 200;
const ref = (description: string) => atMost(REF_MAX, text(description));
const pattern = (description: string) => atMost(QUERY_MAX, text(description));
const browser = int();
const limit = int("Default 20, at most 50.");

export const ARGS = {
  snapshot: object({
    filter: choice(["all", "interactive"], "interactive: only controls, links and headings, flat."),
    within: ref("Only this element's subtree (a ref like e19)."),
    wait_for: pattern("Wait up to 10 s for this text to appear first."),
    max: int("Character budget, default 6000, at most 8000."),
    browser: int("Browser number on this page (default: yours)."),
  }),
  open: object({
    url: atMost(URL_MAX, text("http(s) URL to load. Omit with go.")),
    go: choice(["back", "forward", "reload"], "back, forward or reload instead of a URL."),
    browser,
  }),
  read: object({
    within: ref("Only this element's text (a ref)."),
    cursor: int('From the previous reply\'s "more: cursor=N".'),
    browser,
  }),
  click: object({ ref: required(ref("Element ref from snapshot, like e19.")), double: flag(), browser }),
  type: object({
    ref: required(ref("Field ref from snapshot.")),
    text: atMost(TEXT_MAX, text("Text to insert, at most 2000 chars.")),
    clear: flag("Empty the field first."),
    key: choice(KEYS, "A key to press after the text."),
    browser,
  }),
  screenshot: object({
    ref: ref("Only this element, scrolled into view."),
    width: int("Image width, 320 to 1568, default 1024."),
    browser,
  }),
  console: object({
    level: choice(["error", "warning", "all"]),
    pattern: pattern("Keep messages containing this text."),
    limit,
    browser,
  }),
  network: object({
    pattern: pattern("Keep requests whose URL contains this text."),
    failed: flag("Only failed requests and HTTP errors."),
    limit,
    browser,
  }),
  fill_credential: object({
    ref: required(ref("Field ref from snapshot.")),
    entry: required(ref("V-n, from vault_list.")),
    field: required(choice(["username", "password", "totp"], "totp: the current one-time code.")),
    browser,
  }),
  handoff: object({
    message: required(atMost(MESSAGE_MAX, text("What the user should do, at most 200 chars."))),
    browser,
  }),
};

export type Op = keyof typeof ARGS;
export type Args<K extends Op> = Value<(typeof ARGS)[K]>;
/** One operation, never a DevTools command (ADR 0010, decision 4). */
export type Request = { [K in Op]: { op: K; args: Args<K> } }[Op];

export const isOp = (name: unknown): name is Op => typeof name === "string" && Object.hasOwn(ARGS, name);

/** Refused with a line for the agent when it is not one of the operations, or a field is wrong. */
export function readRequest(value: unknown): Request {
  const { op, args } = (value ?? {}) as { op?: unknown; args?: unknown };
  if (!isOp(op)) throw invalid("bad request: not one of Acta's operations");
  return { op, args: ARGS[op].read(args ?? {}, "") } as Request;
}

export interface Reply {
  ok: boolean;
  text: string;
  /** A JPEG in base64, for `screenshot`. */
  image?: string;
}

export const done = (text: string): Reply => ({ ok: true, text });
export const failed = (text: string): Reply => ({ ok: false, text });
