/**
 * A command that receives values of the vault in its environment (ADR 0018,
 * 4): started by the app, after the person has read it whole. The program gets
 * the values, so the answer to the question is the guard: what is hidden of
 * its output only prevents accidents.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { RunWish } from "../../shared/vault.ts";
import { isOfSession } from "../agent/session.ts";
import { defuse, Fence, oneLine } from "../browser/render.ts";
import { freshPath, withoutSession } from "../claude/program.ts";
import { invalid } from "../error.ts";
import { killTree } from "../git/run.ts";
import { shortId } from "../model.ts";
import type { VaultArgs } from "./args.ts";
import { cleanLines, readRef, type TextFor } from "./http.ts";
import { defaultPort, ENGINES, prop, type VaultEntry } from "./model.ts";
import { type Named, namesOf, shownName } from "./names.ts";

export const COMMAND_MAX = 4_000;
const VARIABLES_MAX = 50;
export const RUN_S = { usual: 120, most: 600 };
export const RUN_BUDGET = 6_000;
const isWindows = process.platform === "win32";
/** Kept of the output, its end. */
const OUTPUT_MAX = 1024 * 1024;
/** After its end, for the last of its output. */
const LEFT_MS = 2_000;
/** What a system takes in one variable. */
const VARIABLE_MAX = isWindows ? 32_000 : 128 * 1024 - 100;

export interface RunPlan {
  command: string;
  cwd: string;
  seconds: number;
  /** What each variable receives. */
  env: [variable: string, named: Named][];
  /** Acta makes `DATABASE_URL` and the others. */
  isDatabase: boolean;
  values: Named[];
  wish: RunWish;
}

/** Why the person could not read all of a command on the bar. */
function hidden(command: string): string | null {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: that is what is looked for
  if (/[\0-\x08\x0b-\x1f\x7f-\x9f]/.test(command)) return "a control character";
  if (/[\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{DI}\u2800]/u.test(command)) return "an invisible character";
  if (/[^\S \t\n]/.test(command)) return "an unusual space";
  if (/[ \t]{20}/.test(command) || /\n[ \t]*\n[ \t]*\n/.test(command)) return "a long blank";
  return isWindows && command.includes("\n") ? "several lines, which cmd.exe does not run" : null;
}

export function planRun(entry: VaultEntry, args: VaultArgs<"vault_run">): RunPlan {
  const id = shortId("vaultEntry", entry.id);
  const command = args.command.replaceAll("\r\n", "\n").trim();
  if (!command) throw invalid("refused: command is empty");
  if (command.length > COMMAND_MAX) {
    throw invalid(`refused: command is ${command.length} chars, at most ${COMMAND_MAX}: the user reads it whole`);
  }
  const wrong = hidden(command);
  if (wrong) throw invalid(`refused: command has ${wrong}: the user must be able to read it whole`);
  if (/\{\{\s*V-\d/i.test(command)) {
    throw invalid(
      `refused: no value goes in a command; name it in env, {"TOKEN": "${id}.secret"}, and use ${isWindows ? "!TOKEN!" : "$TOKEN"}`,
    );
  }
  if (!path.isAbsolute(args.cwd) || hidden(args.cwd) || !isFolder(args.cwd)) {
    throw invalid("refused: cwd must be the full path of a folder that exists");
  }
  // cmd.exe would start in the folder of Windows instead.
  if (isWindows && /^[\\/]{2}/.test(args.cwd)) throw invalid("refused: cwd is on the network; use a drive letter");
  const cwd = path.resolve(args.cwd);
  const seconds = args.timeout ?? RUN_S.usual;
  if (seconds < 1 || seconds > RUN_S.most) throw invalid(`refused: timeout is in seconds, at most ${RUN_S.most}`);

  const asked = Object.entries(args.env ?? {});
  const all = namesOf(entry);
  const isDatabase = entry.kind === "database" && asked.length === 0;
  const isEnv = entry.kind === "env" && asked.length === 0;
  if (asked.length > VARIABLES_MAX) throw invalid(`refused: at most ${VARIABLES_MAX} variables`);
  const env: RunPlan["env"] = isEnv
    ? all.map((named) => [named.name, named])
    : asked.map(([variable, ref]) => {
        if (!/^[a-z_]\w{0,99}$/i.test(variable)) throw invalid(`refused: bad variable name ${oneLine(variable, 40)}`);
        if (typeof ref !== "string") throw invalid(`refused: env gives each variable a name, "${id}.password"`);
        return [variable, readRef(entry, ref.replace(/^\{\{(.*)\}\}$/, "$1"))];
      });
  if (env.length === 0 && !isDatabase) {
    const first = all[0]?.name;
    throw invalid(
      first ? `refused: env is needed, such as {"TOKEN": "${id}.${first}"}` : `refused: ${id} holds no value yet`,
    );
  }
  // cmd.exe reads the line again with the value in it: an `&` there would run the rest of it.
  const variables = isDatabase ? DATABASE_VARIABLES : env.map(([variable]) => variable);
  const plain = command.replaceAll("^", "").toUpperCase();
  const early = isWindows && variables.find((one) => new RegExp(`%${one}[%:]`, "i").test(plain));
  if (early) throw invalid(`refused: write !${early}!, not %${early}%: cmd.exe would run what is in the value`);
  const gives: RunWish["gives"] = isDatabase
    ? { database: DATABASE_VARIABLES }
    : isEnv
      ? { all: env.map(([variable]) => variable) }
      : { map: env.map(([variable, named]) => ({ variable, field: shownName(entry, named) })) };
  const values = isDatabase ? all.filter((one) => one.name === "password") : env.map(([, named]) => named);
  return { command, cwd, seconds, env, isDatabase, values, wish: { use: "run", command, folder: cwd, gives } };
}

function isFolder(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

export const DATABASE_VARIABLES = ["DATABASE_URL", "DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD"];
const SCHEMES: Partial<Record<(typeof ENGINES)[number], string>> = {
  ...{ postgresql: "postgresql", mysql: "mysql", mongodb: "mongodb" },
};
/** As SQL Server's connection strings quote what has a special character. */
const quoted = (value: string) => (/[;="'{}\s]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** A URL, or the engine's own connection string. Oracle's has no sign-in: the variables beside it do. */
export function databaseVariables(entry: VaultEntry, password: string): Record<string, string> {
  const value = (name: string) => prop(entry, name)?.value ?? "";
  const engine = ENGINES.find((one) => one === value("engine")) ?? "postgresql";
  const user = entry.username ?? "";
  const host = value("host") || "localhost";
  const port = value("port") || String(defaultPort("database", engine) ?? "");
  const name = value("database");
  const scheme = SCHEMES[engine];
  const part = encodeURIComponent;
  const signIn = user || password ? `${part(user)}${password && `:${part(password)}`}@` : "";
  const at = `${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${port}`;
  const url = scheme
    ? `${scheme}://${signIn}${at}/${part(name)}`
    : engine === "oracle"
      ? `${at}/${name}`
      : `Server=${host},${port};Database=${quoted(name)};User Id=${quoted(user)};Password=${quoted(password)}`;
  return { DATABASE_URL: url, DB_HOST: host, DB_PORT: port, DB_NAME: name, DB_USER: user, DB_PASSWORD: password };
}

/** What the command's environment gets, by variable. Throws the line for the agent when it cannot. */
export function variablesOf(entry: VaultEntry, plan: RunPlan, textFor: TextFor): Record<string, string> {
  const password = plan.values[0];
  const given = plan.isDatabase
    ? databaseVariables(entry, password ? textFor(password) : "")
    : Object.fromEntries(plan.env.map(([variable, named]) => [variable, textFor(named)]));
  const plain = plan.command.replaceAll("^", "").toUpperCase();
  for (const [variable, value] of Object.entries(given)) {
    // A pipe, `call`, and every program that is a batch file, npm for one, read the line again with the value in it.
    if (isWindows && plain.includes(`!${variable.toUpperCase()}`) && /[&|<>^%"()!\r\n]/.test(value)) {
      throw invalid(
        `refused: cmd.exe could run a part of this value; without !${variable}!, let the program read ${variable} itself`,
      );
    }
    if (value.includes("\0")) throw invalid(`refused: the value for ${variable} cannot be put in a variable`);
    if (Buffer.byteLength(value) > VARIABLE_MAX) throw invalid(`refused: the value for ${variable} is too large`);
  }
  return given;
}

export interface RunAnswer {
  code: number | null;
  /** What ended it, when it did not end by itself. */
  ended: "timeout" | "cancelled" | null;
  output: string;
  /** More was said before. */
  cut: boolean;
  seconds: number;
}

/** The values are in the child's environment only: never in an argument, a file or this process's own. */
export async function runCommand(
  { command, cwd, seconds }: RunPlan,
  given: Record<string, string>,
  signal: AbortSignal,
): Promise<RunAnswer> {
  const own = Object.fromEntries(Object.entries(withoutSession(process.env)).filter(([name]) => !isOfSession(name)));
  // Only then: elsewhere it takes the `!` of a text away.
  const isDelayed = Object.keys(given).some((name) => command.toUpperCase().includes(`!${name.toUpperCase()}`));
  const names = new Set([...Object.keys(given), "PATH"].map((name) => (isWindows ? name.toUpperCase() : name)));
  const kept = Object.entries(own).filter(([name]) => !names.has(isWindows ? name.toUpperCase() : name));
  const env = { ...Object.fromEntries(kept), PATH: await freshPath(), ...given };
  signal.throwIfAborted();
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const [shell, args] = isWindows
      ? [
          path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe"),
          ["/d", isDelayed ? "/v:on" : "/v:off", "/s", "/c", `"${command}"`],
        ]
      : ["/bin/sh", ["-c", command]];
    const child = spawn(shell, args, {
      ...{ cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, windowsVerbatimArguments: true },
      // A process group of its own, to be ended whole.
      detached: !isWindows,
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let cut = false;
    let ended: RunAnswer["ended"] = null;
    const closeOutput = () => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    };
    const end = (how: "timeout" | "cancelled") => {
      ended ??= how;
      if (child.pid !== undefined) killTree(child.pid);
      // One that left its group may hold the output open.
      closeOutput();
    };
    const timer = setTimeout(() => end("timeout"), seconds * 1000);
    const cancelled = () => end("cancelled");
    signal.addEventListener("abort", cancelled, { once: true });
    const heard = (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      while (size - (chunks[0]?.length ?? size) >= OUTPUT_MAX) {
        size -= chunks.shift()?.length ?? 0;
        cut = true;
      }
    };
    child.stdout?.on("data", heard);
    child.stderr?.on("data", heard);
    const over = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancelled);
    };
    child.on("error", (error) => {
      over();
      reject(error);
    });
    let left: NodeJS.Timeout | undefined;
    // A program that it left behind may keep the output open.
    child.on("exit", () => {
      left = setTimeout(closeOutput, LEFT_MS);
    });
    child.on("close", (code) => {
      clearTimeout(left);
      over();
      // What it left behind has the values too: the person allowed the command, not what comes after.
      if (!isWindows && child.pid !== undefined) killTree(child.pid);
      const seconds = (performance.now() - started) / 1000;
      resolve({ code, ended, output: Buffer.concat(chunks).toString(), cut, seconds });
    });
  });
}

/** The end of the output: that is where a command says what went wrong. */
export function runReply({ code, ended, output, cut, seconds }: RunAnswer, hide: (text: string) => string): string {
  const time = `${seconds.toFixed(1)} s`;
  const how = ended === "timeout" ? `stopped after ${time}` : `exit ${code ?? "by a signal"}, ${time}`;
  const text = defuse(hide(cleanLines(output)));
  if (!text) return `${how}, no output`;
  const fence = new Fence("command output");
  const room = RUN_BUDGET - how.length - fence.cost - 60;
  const shown = text.length > room ? text.slice(-room) : text;
  const rest = text.length - shown.length;
  const before = rest > 0 || cut ? `, the end of the output (${rest}${cut ? "+" : ""} chars before)` : "";
  return `${how}${before}\n${fence.around([shown])}`;
}
