import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { NotInstalled, runAgent } from "../../src/core/claude/setup.ts";
import { tempDir } from "../helpers.ts";

/** A computer whose shell adds a directory that Acta's own `PATH` lacks. */
function computer(profile: (bin: string) => string) {
  const HOME = tempDir();
  const bin = path.join(HOME, "nvm");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(HOME, ".bash_profile"), profile(bin));
  const env = { HOME, SHELL: "/bin/bash", PATH: "/usr/bin:/bin" };
  const add = () => fs.writeFileSync(path.join(bin, "agy"), '#!/bin/sh\necho "ran $1"\n', { mode: 0o755 });
  return { env, add };
}

describe.skipIf(process.platform === "win32")("an agent that only the user's shell finds", () => {
  test("runs, and is not installed once the shell says so", async () => {
    const { env, add } = computer((bin) => `echo hello\nexport PATH="${bin}:$PATH"\n`);
    await expect(runAgent("gemini", ["plugin"], env)).rejects.toBeInstanceOf(NotInstalled);
    add();
    expect(await runAgent("gemini", ["plugin"], env)).toBe("ran plugin\n");
  });

  test("is not said to be missing when the shell does not answer", async () => {
    const { env } = computer(() => "exit 1\n");
    const refused = await runAgent("gemini", [], env).catch((error) => error);
    expect(refused).toBeInstanceOf(Error);
    expect(refused).not.toBeInstanceOf(NotInstalled);
    const fish = await runAgent("gemini", [], { ...env, SHELL: "/usr/bin/fish" }).catch((error) => error);
    expect(fish).not.toBeInstanceOf(NotInstalled);
  });
});
