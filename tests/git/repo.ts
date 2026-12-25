/** Repositories made with the real git: fixed dates, no network, no config of the user's. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { environment } from "../../src/core/git/run.ts";
import { tempDir } from "../helpers.ts";

export const T0 = 1_790_000_000;

export class TestRepo {
  readonly tmp = fs.realpathSync.native(tempDir());
  readonly dir = path.join(this.tmp, "work");
  #clock = T0;

  constructor() {
    fs.mkdirSync(this.dir);
    this.git("init", "-q", "-b", "main");
    this.configure();
  }

  configure(dir = this.dir) {
    const settings = {
      "user.name": "Alexandre",
      "user.email": "alexandre@example.com",
      "commit.gpgsign": "false",
      "tag.gpgsign": "false",
      "core.autocrlf": "false",
    };
    for (const [key, value] of Object.entries(settings)) this.gitIn(dir, "config", key, value);
  }

  git = (...args: string[]) => this.gitIn(this.dir, ...args);

  gitIn(dir: string, ...args: string[]): string {
    const { status, stdout, stderr } = this.tryGit(dir, args);
    if (status !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`);
    return stdout;
  }

  tryGit(dir: string, args: string[], input?: string) {
    this.#clock += 60;
    const date = `${this.#clock} +0000`;
    return spawnSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      ...(input !== undefined && { input }),
      env: {
        ...environment(),
        ...{ GIT_AUTHOR_NAME: "Alexandre", GIT_AUTHOR_EMAIL: "alexandre@example.com", GIT_AUTHOR_DATE: date },
        ...{ GIT_COMMITTER_NAME: "Alexandre", GIT_COMMITTER_EMAIL: "alexandre@example.com", GIT_COMMITTER_DATE: date },
      },
    });
  }

  write(rel: string, text: string | Buffer) {
    const file = path.join(this.dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }

  commit(rel: string, text: string | Buffer, message: string): string {
    this.write(rel, text);
    this.git("add", "--", rel);
    this.git("commit", "-q", "-m", message);
    return this.head();
  }

  head = () => this.git("rev-parse", "HEAD").trim();
  has = (rel: string) => fs.existsSync(path.join(this.dir, rel));
}

/** A command that leaves a file when it runs: git's shell reads it the same on every system. */
export const leaves = (name: string) => `echo ran > ${name}`;

/** Runs `action`, then requires that git took no lock and left the index as it was. */
export async function untouched<T>(dir: string, action: () => Promise<T>): Promise<T> {
  const dot = path.join(dir, ".git");
  const gitDir = fs.statSync(dot).isDirectory() ? dot : fs.readFileSync(dot, "utf8").slice("gitdir:".length).trim();
  const index = () => {
    const stat = fs.statSync(path.join(gitDir, "index"), { throwIfNoEntry: false });
    return stat && [stat.mtimeMs, stat.size, stat.ino];
  };
  const before = index();
  const result = await action();
  expect(fs.existsSync(path.join(gitDir, "index.lock"))).toBe(false);
  expect(index()).toEqual(before);
  return result;
}
