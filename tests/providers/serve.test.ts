import { expect, test, vi } from "vitest";
import type { Cli } from "../../src/cli/cli.ts";
import { run } from "../../src/cli/commands.ts";

const served = vi.hoisted(() => vi.fn());
vi.mock("../../src/cli/server.ts", () => ({ serveAgent: (_: Cli, provider: string) => served(provider) }));

test("a server says who it was set up for, whatever agent's terminal it was started from", async () => {
  vi.stubEnv("CODEX_THREAD_ID", "one");
  await run({} as Cli, ["mcp"]);
  await run({} as Cli, ["mcp", "--for", "codex"]);
  expect(served.mock.calls.flat()).toEqual(["claude", "codex"]);
});
