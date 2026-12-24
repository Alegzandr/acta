/**
 * Runs an install that the user confirmed (ADR 0013, section 3): one at a time,
 * with no window, its last lines in memory and never in a file. It has no limit
 * and cannot be stopped: an installer cut half way does more harm than waiting.
 * It goes on when Acta quits.
 */
import { spawn } from "node:child_process";
import type { Readable } from "node:stream";
import { command } from "../claude/launch.ts";
import { envName } from "../claude/program.ts";
import { currentOs } from "../paths.ts";

export const LOG_LINES = 400;

/** Ends with the installer's own code. The relay alone may write to a pipe that nobody reads. */
const RELAYED = `exec 4>&1
code=$( { { "$@" 2>&1 3>&- 4>&-; echo $? >&3; } | {
  trap "" PIPE
  while IFS= read -r line || [ -n "$line" ]; do printf "%s\\n" "$line" 2>/dev/null >&4 || :; done
} 3>&-; } 3>&1 )
exit "$code"`;

/** Null: it was stopped by the system. */
export type Ended = { code: number | null } | "no_start";

/** Resolves once it ended and all it wrote was read. `program` is a full path. */
export function runInstall(
  [program = "", ...args]: string[],
  { env, line }: { env: NodeJS.ProcessEnv; line(text: string): void },
): Promise<Ended> {
  // Through a shell, for the install to outlive Acta. On Windows only the program that Acta itself starts
  // ends with it. Elsewhere a relay reads the installer to its end: one that stops at its first error
  // would stop at its first line written to nobody.
  const started =
    currentOs === "windows"
      ? command({ kind: "shim", path: program, comspec: env[envName(currentOs, env, "ComSpec")] ?? "cmd.exe" }, args)
      : { program: "/bin/sh", args: ["-c", RELAYED, "sh", program, ...args] };
  if (!started) return Promise.resolve("no_start");
  const { args: words } = started;
  const verbatim = typeof words === "string";
  return new Promise((resolve) => {
    const child = spawn(started.program, verbatim ? [words] : words, {
      ...{ env, windowsHide: true, windowsVerbatimArguments: verbatim, detached: currentOs !== "windows" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.on("error", () => resolve("no_start"));
    const read = (stream: Readable) => {
      let rest = "";
      stream.setEncoding("utf8").on("data", (text: string) => {
        const lines = (rest + text).split("\n");
        rest = lines.pop() ?? "";
        for (const one of lines) line(plainLine(one));
      });
      stream.on("end", () => rest && line(plainLine(rest)));
    };
    read(child.stdout);
    read(child.stderr);
    child.on("close", (code) => resolve({ code: stoppedBySystem(code) ? null : code }));
  });
}

/** How a shell tells of a program that a signal ended. */
const stoppedBySystem = (code: number | null) => currentOs !== "windows" && code !== null && code > 128 && code < 160;

const ESC = "\u001b";
const SEQUENCES = new RegExp(
  [
    `${ESC}\\[[ -?]*[@-~]`, // colours and moves
    `${ESC}\\][^\u0007${ESC}]*(?:\u0007|${ESC}\\\\)?`, // titles and links
    `${ESC}[()*+].`, // character sets
    `${ESC}.?`,
  ].join("|"),
  "g",
);

/** A line as one reads it: no control sequence, and of a line written over itself, the last state. */
export function plainLine(text: string): string {
  const last = text.replace(SEQUENCES, "").replace(/\r+$/, "").split("\r").at(-1) ?? "";
  return last
    .replaceAll("\t", " ")
    .replace(/\p{Cc}/gu, "")
    .trimEnd();
}
