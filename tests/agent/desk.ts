/** A repository and a database, with `acta` run in this process: its commands, and its MCP server without the pipes. */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, vi } from "vitest";
import type { Cli } from "../../src/cli/cli.ts";
import { run } from "../../src/cli/commands.ts";
import { answer, type Content } from "../../src/cli/mcp.ts";
import { AgentServer } from "../../src/cli/server.ts";
import { launchFromEnv } from "../../src/core/agent/session.ts";
import type { Store } from "../../src/core/store/store.ts";
import { TestRepo } from "../git/repo.ts";
import { openStore, tempDir } from "../helpers.ts";

type Args = Record<string, unknown>;
type Env = Record<string, string>;

const sessions: ClaudeSession[] = [];

/** Nothing of the machine's own Claude Code or Acta reaches a test, and the day never changes in one. */
export function quietDesk(): void {
  beforeEach(() => {
    for (const name of Object.keys(process.env)) if (/^(ACTA|CLAUDE)/.test(name)) vi.stubEnv(name, undefined);
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 12) });
  });
  afterEach(async () => {
    // Each keeps the presence database open, and Windows deletes no open file.
    for (const { server } of sessions.splice(0)) await server.ended();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
}

/** One session of Claude Code, as its MCP server sees it. */
export class ClaudeSession {
  readonly server: AgentServer;
  #id = 0;

  constructor(cli: Cli, env: Env, cwd: string) {
    this.server = new AgentServer(cli, launchFromEnv(env, cwd));
    sessions.push(this);
  }

  rpc(method: string, params: Args = {}) {
    return answer(this.server, { id: ++this.#id, method, params }) as Promise<{ result: never; error?: object }>;
  }

  async content(name: string, args: Args = {}): Promise<{ content: Content[]; isError?: true }> {
    return (await this.rpc("tools/call", { name, arguments: args })).result;
  }

  /** What the model reads; a refusal starts with "refused: ". */
  async call(name: string, args: Args = {}): Promise<string> {
    const { content, isError } = await this.content(name, args);
    const text = content.map((c) => (c.type === "text" ? c.text : `<${c.mimeType}>`)).join("\n");
    return isError ? `refused: ${text}` : text;
  }
}

export class Desk {
  readonly repo = new TestRepo();
  readonly store: Store;
  readonly cli: Cli;
  /** A keyring that may be locked, and what a process apart answers then. */
  apart: Cli["apart"] | null = null;
  #out: string[] = [];

  constructor(store = openStore()) {
    this.store = store;
    this.repo.commit("src/b.ts", "one\n", "one");
    this.cli = {
      version: "0.0.0",
      store: () => store,
      existingStore: () => store,
      mayWait: () => this.apart !== null,
      apart: (args, input) => this.apart?.(args, input) ?? null,
      dataDir: () => store.dir,
      print: (text) => void this.#out.push(text),
      warn: (text) => void this.#out.push(`warning: ${text}`),
    };
  }

  session(id = "s1", env: Env = {}, cwd = this.repo.dir): ClaudeSession {
    return new ClaudeSession(this.cli, { CLAUDE_CODE_SESSION_ID: id, CLAUDE_PROJECT_DIR: cwd, ...env }, cwd);
  }

  /** `acta <argv>` in the repository: what it printed, after its exit code when that is not 0. */
  async run(
    argv: string[],
    { input = "", env = {}, cwd = this.repo.dir }: { input?: string; env?: Env; cwd?: string } = {},
  ) {
    vi.spyOn(process, "cwd").mockReturnValue(cwd);
    vi.spyOn(process, "stdin", "get").mockReturnValue(Readable.from([Buffer.from(input)]) as typeof process.stdin);
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    this.#out = [];
    try {
      const code = await run(this.cli, argv);
      return [...(code === 0 ? [] : [`exit ${code}`]), ...this.#out].join("\n");
    } finally {
      for (const name of Object.keys(env)) vi.stubEnv(name, undefined);
      vi.mocked(process.cwd).mockRestore();
    }
  }

  /** Without what differs from one run or machine to the next. */
  steady(text: string): string {
    return text
      .replaceAll(this.repo.dir, "REPO")
      .replace(/REPO\\+(?=\w)/g, "REPO/")
      .replace(/\b1798\d{9}\b/g, "TIME")
      .replace(/acta data [\da-f]{8}/g, "acta data ········");
  }
}

/** A file beside the repository. */
export function aside(name: string, text: string | Buffer): string {
  const file = path.join(tempDir(), name);
  fs.writeFileSync(file, text);
  return file;
}
