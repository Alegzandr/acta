/** `acta` as a command line: usage, who may do what, its server's protocol, and backups. */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, expect, test } from "vitest";
import { lines } from "../src/cli/cli.ts";
import { addNote } from "../src/core/store/notes.ts";
import { projects } from "../src/core/store/records.ts";
import { aside, Desk, quietDesk } from "./agent/desk.ts";
import { tempDir } from "./helpers.ts";

quietDesk();

describe("usage", () => {
  test("every command has its help, and a wrong one exits with 2", async () => {
    const desk = new Desk();
    const help = await desk.run([]);
    const names = [...help.matchAll(/^ {2}(\w[\w-]*(?: \w[\w-]*)?) {2,}\S/gm)].map((m) => m[1] ?? "");
    expect(names).toEqual(expect.arrayContaining(["setup", "link", "brief", "kb read", "folders commit", "mcp"]));
    for (const name of names) {
      expect(await desk.run([...name.split(" "), "--help"]), name).toContain(`Usage: acta ${name}`);
    }
    expect(await desk.run(["--version"])).toBe("acta 0.0.0");
    for (const wrong of [["nope"], ["kb", "nope"], ["brief", "a", "b"], ["brief", "--nope"], ["kb", "read"]]) {
      expect(await desk.run(wrong), wrong.join(" ")).toMatch(/^exit 2\nwarning: acta: .*Run 'acta --help'/);
    }
  });

  test("any variable of Claude Code's makes the caller Claude Code", async () => {
    const desk = new Desk();
    await desk.run(["link", "--keep-auto-memory"]);
    for (const env of [{ CLAUDECODE: "1" }, { CLAUDE_CODE_ENTRYPOINT: "cli" }, { CLAUDE_PROJECT_DIR: "/x" }]) {
      for (const argv of [
        ["folders", "commit", "push"],
        ["brief", "--json"],
        ["export", "/tmp/x"],
      ]) {
        expect(await desk.run(argv, { env: env as never }), argv.join(" ")).toMatch(/^exit 1\n/);
      }
    }
  });
});

test("a hook never fails, and is silent outside a linked folder", async () => {
  const desk = new Desk();
  const input = JSON.stringify({ cwd: tempDir(), tool_input: { command: "git push --force" } });
  for (const event of ["session-start", "pre-compact", "pre-git", "nope"]) {
    expect(await desk.run(["hook", event], { input })).toBe("");
    expect(await desk.run(["hook", event], { input: "{ not json" })).toBe("");
  }
});

test("the server speaks the protocol its client asks for, and answers what it does not know", async () => {
  const session = new Desk().session();
  const initialize = (protocolVersion: string) => session.rpc("initialize", { protocolVersion });
  expect(await initialize("2025-06-18")).toMatchObject({
    result: { protocolVersion: "2025-06-18", serverInfo: { name: "acta" }, capabilities: { tools: {} } },
  });
  expect(await initialize("1999-01-01")).toMatchObject({ result: { protocolVersion: "2025-11-25" } });
  expect(await session.rpc("ping")).toMatchObject({ result: {} });
  expect(await session.rpc("resources/list")).toMatchObject({ error: { code: -32601 } });
  expect(await session.rpc("tools/call", { name: "nope" })).toMatchObject({ error: { code: -32602 } });
  expect(await session.call("brief", { id: 4 })).toMatch(/^refused: /);
});

test("a backup goes out with a passphrase and comes back", { timeout: 60_000 }, async () => {
  const desk = new Desk();
  await desk.run(["link", "--keep-auto-memory"]);
  const file = path.join(tempDir(), "out.acta-backup");
  const argv = ["export", file, "--passphrase-stdin"];
  expect(await desk.run(argv, { input: "short\n" })).toMatch(/^exit 1/);
  expect(fs.existsSync(file)).toBe(false);
  expect(await desk.run(argv, { input: "correct horse battery\n" })).toMatch(/^ok/);
  expect(fs.readFileSync(file).includes("work")).toBe(false);
  expect(await desk.run(argv, { input: "correct horse battery\n" })).toContain("the file exists");

  const other = new Desk();
  const back = ["import", file, "--passphrase-stdin"];
  expect(await other.run(back, { input: "wrong wrong wrong\n" })).toMatch(/^exit 1/);
  expect(await other.run([...back, "--dry-run"], { input: "correct horse battery\n" })).toContain("nothing written");
  expect(projects(other.store)).toEqual([]);
  await other.run(back, { input: "correct horse battery\n" });
  expect(projects(other.store).map(({ title }) => title)).toEqual(["work"]);
});

test("a message is one line, whatever its text holds", async () => {
  const message = JSON.stringify({ text: "a\u2028b\u2029c é" });
  const bytes = Buffer.from(`${message}\r\n\n${message}`);
  // Cut anywhere, inside a character too.
  const chunks = Array.from({ length: Math.ceil(bytes.length / 7) }, (_, i) => bytes.subarray(i * 7, i * 7 + 7));
  const seen: string[] = [];
  for await (const line of lines(Readable.from(chunks))) seen.push(line);
  expect(seen).toEqual([`${message}\r`, "", message]);
});

test("a text that is not UTF-8 is refused, not stored damaged", async () => {
  const desk = new Desk();
  await desk.run(["link", "--keep-auto-memory"]);
  const file = aside("latin1.md", Buffer.from("Résumé", "latin1"));
  for (const argv of [
    ["create", "topic", "--file", file],
    ["kb", "import", file],
  ]) {
    expect(await desk.run(argv), argv[0]).toMatch(/^exit 1\n.*not UTF-8 text/);
  }
});

test("an option is given once, except a list", async () => {
  const desk = new Desk();
  await desk.run(["link", "--keep-auto-memory"]);
  for (const text of ["One", "Two"]) addNote(desk.store, { projectId: 1, text }, "human");
  expect(await desk.run(["create", "dismiss", "--from-notes", "N-1", "--from-notes", "N-2"])).toMatch(/N-1.*N-2/);
  expect(await desk.run(["export", "x", "--project", "P-1", "--project", "P-2"])).toMatch(/^exit 2\n.*more than once/);
  expect(await desk.run(["setup", "--check", "--undo"])).toMatch(/^exit 2/);
  expect(await desk.run(["setup", "--no-prereqs"])).toMatch(/^exit 2/);
});
