/** Runs another program to its end, or kills it and all it started. */
import { spawn } from "node:child_process";
import { killTree } from "./git/run.ts";

export interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Null past `limit`, also when only something it started still holds its
 * output. Rejects when it cannot start. `args` as one text is a Windows command
 * line, passed as it is.
 */
export function runWithin(
  { program, args }: { program: string; args: string[] | string },
  { limit, input = "", env = process.env }: { limit: number; input?: string; env?: NodeJS.ProcessEnv },
): Promise<Ran | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, typeof args === "string" ? [args] : args, {
      env,
      windowsHide: true,
      windowsVerbatimArguments: typeof args === "string",
      // A process group of its own, to be killed whole.
      detached: process.platform !== "win32",
    });
    const [out, err]: [Buffer[], Buffer[]] = [[], []];
    const timer = setTimeout(() => {
      if (child.pid !== undefined) killTree(child.pid);
      child.stdout.destroy();
      child.stderr.destroy();
      resolve(null);
    }, limit);
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const text = (chunks: Buffer[]) => Buffer.concat(chunks).toString("utf8");
      resolve({ code: code ?? -1, stdout: text(out), stderr: text(err) });
    });
    // It may end without reading it.
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
