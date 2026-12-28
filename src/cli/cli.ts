/** What the commands of `acta` share: their shape, the session they run in, and where their text comes from. */
import fs from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { parseArgs } from "node:util";
import type { Agent } from "../core/agent/agent.ts";
import { askPresence } from "../core/agent/place.ts";
import { agentIn, type Launch, launchFromEnv, resolveSession } from "../core/agent/session.ts";
import { sessionPage } from "../core/claude/session-rules.ts";
import { ActaError, ifThere, invalid } from "../core/error.ts";
import { type Author, isAgent, shortId } from "../core/model.ts";
import { placeOfOwner } from "../core/store/owners.ts";
import type { Store } from "../core/store/store.ts";
import { ABOUT, isProvider, type Provider } from "../shared/providers.ts";

export interface Cli {
  version: string;
  /** Opened on first use: help, `tools/list` and refusals need no database. */
  store(): Store;
  /** Whether opening the store may wait for the person: a locked keyring on Linux, which holds the whole process. */
  mayWait(): boolean;
  /** `acta <args>` in a process that is stopped when it takes too long: what it printed, or null when it did not end well. */
  apart(args: string[], input: string): string | null;
  /** Null when there is no database yet: a check never creates one, nor its key. */
  existingStore(): Store | null;
  /** Found without opening anything. */
  dataDir(): string;
  print(text: string): void;
  warn(text: string): void;
}

/** Wrong usage: exit code 2. Anything else that fails exits with 1. */
export class Usage extends Error {}

/** For a command that asks for a non-zero exit code after it printed its answer. */
export class Failed extends Error {}

// ---- a command ----

export interface Option {
  type: "flag" | "text" | "int";
  about: string;
  /** What the help shows for the value: `T-n`. */
  value?: string;
  /** Takes a list, separated by commas: given twice, the lists are joined. */
  list?: true;
}
type Options = Record<string, Option>;
type OptionValues<O extends Options> = {
  [K in keyof O]: O[K]["type"] extends "flag" ? boolean : (O[K]["type"] extends "int" ? number : string) | undefined;
};

export interface Command {
  about: string;
  /** `<id> [path]`: the arguments it takes, those in brackets optional. */
  args: string;
  options: Options;
  /** Left out of the help. */
  hidden: boolean;
  run(cli: Cli, args: readonly string[], options: Record<string, never>): void | Promise<void>;
}

/** An argument that `args` declares as `<name>` is always there. */
export function command<const O extends Options>(spec: {
  about: string;
  args?: string;
  options?: O;
  hidden?: boolean;
  run(cli: Cli, args: readonly string[], options: OptionValues<O>): void | Promise<void>;
}): Command {
  return { args: "", options: {}, hidden: false, ...spec } as unknown as Command;
}

export const JSON_OUT = { json: { type: "flag", about: "Structured output, for scripts" } } as const;
export const FILE = {
  file: { type: "text", value: "PATH", about: "Read the text from this file instead of stdin" },
} as const;

/** For what an agent starts, or is set up by. Without it, Claude Code. */
export const FOR = {
  for: { type: "text", value: "AGENT", about: "claude, codex or gemini. Without it: claude" },
} as const;
/** Undefined when it was not said. */
export function providerOf({ for: agent }: { for?: string | undefined }): Provider | undefined {
  if (agent !== undefined && !isProvider(agent)) throw new Usage("--for takes claude, codex or gemini");
  return agent;
}

/** Runs `command` with what follows its name. */
export async function runCommand(cli: Cli, { args, options, run }: Command, given: string[]): Promise<void> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    const known = Object.entries(options).map(([name, { type }]) => [
      name,
      { type: type === "flag" ? "boolean" : "string", multiple: true } as const,
    ]);
    parsed = parseArgs({ args: given, options: Object.fromEntries(known), allowPositionals: true });
  } catch (error) {
    // The first sentence names the option. Node's advice after it does not fit.
    throw new Usage((error as Error).message.split(/[.\n]/, 1)[0]);
  }
  const names = args.split(" ").filter(Boolean);
  const missing = names.slice(parsed.positionals.length).find((name) => name.startsWith("<"));
  if (missing) throw new Usage(`${missing} is missing`);
  const extra = parsed.positionals[names.length];
  if (extra !== undefined) throw new Usage(`unexpected argument '${extra}'`);
  const values = Object.entries(options).map(([name, { type, list }]) => {
    const all = (parsed.values[name] ?? []) as (string | boolean)[];
    if (list && all.length > 0) return [name, all.join(",")];
    if (all.length > 1) throw new Usage(`--${name} is given more than once`);
    const [value] = all;
    if (type === "flag") return [name, value === true];
    if (type !== "int" || value === undefined) return [name, value];
    if (!/^\d{1,15}$/.test(String(value))) throw new Usage(`--${name} takes a whole number`);
    return [name, Number(value)];
  });
  await run(cli, parsed.positionals, Object.fromEntries(values));
}

// ---- who runs it, and where ----

/** An agent, when one runs the command. */
export const author = (env: NodeJS.ProcessEnv = process.env): Author => agentIn(env) ?? "human";

/** For what only the user does. `what` is the sentence that the agent reads. */
export function onlyTheUser(what: string): void {
  const who = author();
  if (isAgent(who)) throw invalid(who === "claude" ? what : what.replace("Claude Code", ABOUT[who].name));
}

/**
 * The project that Acta knows the agent's session to be in: that of the page
 * whose terminal it runs in, else the one its running server registered. Null
 * when neither says: a session without Acta's server, or in no project.
 */
export function projectOfSession(store: Store, { token, sessionId }: Launch = launchFromEnv()): number | null {
  const at = sessionPage(store, token);
  const place = at.kind === "launched" ? ifThere(() => placeOfOwner(store, at.page)) : null;
  if (place || !sessionId) return place?.projectId ?? null;
  return askPresence(store, (presence) => presence.projectOf(sessionId, Date.now()));
}

/**
 * The session is about the directory the user is in: `CLAUDE_PROJECT_DIR` is
 * for the server. An agent's stays in its project wherever its shell went, and
 * whatever variables it gave the command.
 */
export async function agentHere(cli: Cli): Promise<Agent> {
  const store = cli.store();
  const by = author();
  const launch = { ...launchFromEnv(), dir: process.cwd() };
  const session = await resolveSession(store, launch, by);
  const own = isAgent(by) ? projectOfSession(store, launch) : null;
  if (own === null || own === session.projectId) return { store, session };
  const home = { ...launch, dir: null, project: shortId("project", own), epic: null, topic: null };
  return { store, session: await resolveSession(store, home, by) };
}

const agentName = () => (author() === "claude" ? "in Claude Code" : "in an agent's session");

/** `--json` gives stored text without the fence: for scripts, not for Claude Code. */
export function jsonAllowed(json: boolean, name: string): boolean {
  if (json) {
    onlyTheUser(`${name} --json is for scripts; ${agentName()} use ${name} without --json (stored text is fenced)`);
  }
  return json;
}

// ---- text, never from arguments: other processes can read those ----

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "unexpected";

export function readFile(file: string, what = "the file"): Buffer {
  try {
    return fs.readFileSync(file);
  } catch (error) {
    throw invalid(`cannot read ${what}: ${errorCode(error)}`);
  }
}

/** Refused rather than stored with its accents lost: an old text file, or a pipe of PowerShell's. */
function utf8(bytes: Buffer, what: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw invalid(`cannot read ${what}: it is not UTF-8 text`);
  }
}

async function stdinBytes(limit = Number.POSITIVE_INFINITY): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= limit) break;
  }
  return Buffer.concat(chunks);
}

/** What Claude Code sends a hook or the status line, up to `limit` bytes: never refused. */
export const readInput = async (limit: number): Promise<string> => (await stdinBytes(limit)).toString("utf8");

export const readStdin = async (): Promise<string> => utf8(await stdinBytes(), "stdin");
export const readTextFile = (file: string, what = "the file"): string => utf8(readFile(file, what), what);
export const readText = async (file?: string): Promise<string> =>
  file === undefined ? readStdin() : readTextFile(file);

/**
 * The lines of a stream, as they come. Not `readline`: since Node 24 it also
 * ends a line at U+2028 and U+2029, which JSON allows inside a string.
 */
export async function* lines(stream: NodeJS.ReadableStream): AsyncGenerator<string> {
  const decoder = new StringDecoder("utf8");
  let rest = "";
  for await (const chunk of stream) {
    const parts = decoder.write(chunk as Buffer).split("\n");
    parts[0] = rest + parts[0];
    rest = parts.pop() ?? "";
    yield* parts;
  }
  rest += decoder.end();
  if (rest) yield rest;
}

/** Of stdin, which is closed after it. */
export async function firstLine(): Promise<string> {
  for await (const line of lines(process.stdin)) return line.replace(/\r$/, "");
  return "";
}

/** Asks on the terminal. `--yes` answers for a script, which has none. */
export async function confirmed(question: string, { yes, what }: { yes: boolean; what: string }): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY) throw invalid(`no terminal to ask on; pass --yes to ${what} without asking`);
  process.stderr.write(`${question} [y/N] `);
  return /^\s*y(es)?\s*$/i.test(await firstLine());
}

/** One JSON object from a text; `what` starts the refusal. */
export function jsonObject(text: string, what: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // The parser's own message quotes the text.
    throw invalid(`${what}: not valid JSON`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid(`${what}: not an object`);
  return value as Record<string, unknown>;
}

/** Fails when the file is there, so nothing is overwritten. Readable by the user only. */
export function writeNewFile(file: string, text: string): void {
  try {
    fs.writeFileSync(file, text, { flag: "wx", mode: 0o600, flush: true });
  } catch (error) {
    throw writeError(error);
  }
}

export const FILE_EXISTS = "the file exists; choose a new path";
export function writeError(error: unknown): unknown {
  if (error instanceof ActaError || !(error instanceof Error && "code" in error)) return error;
  return invalid(error.code === "EEXIST" ? FILE_EXISTS : `cannot write: ${error.code}`);
}
