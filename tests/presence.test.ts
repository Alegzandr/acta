import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { build } from "esbuild";
import { expect, test } from "vitest";
import { connect, withInitLock } from "../src/core/db.ts";
import { Key } from "../src/core/keys.ts";
import {
  ACTIVITY_CHARS,
  activityLine,
  type NewSession,
  PRESENCE_FILE,
  Presence,
  parseKbRecent,
  STALE_MS,
  shortTool,
} from "../src/core/presence.ts";
import { tempDir } from "./helpers.ts";

const key = Key.fromHex("ab".repeat(32)) as Key;
const T0 = 1_700_000_000_000;
const session = (id: string, more: Partial<NewSession> = {}): NewSession => ({
  ...{ id, projectId: 1, focus: "T-12", worksOn: "T-12", launch: null, instance: null, ...more },
});

function opened(dir = tempDir()): Presence {
  return new Presence(dir, key);
}

test("a session lives while it beats, then ends or goes stale", () => {
  const p = opened();
  p.register(session("a"), T0);
  p.register(session("b"), T0);
  p.heartbeat("a", T0 + STALE_MS);
  expect(p.live(T0 + STALE_MS).map(({ id }) => id)).toEqual(["a"]);
  p.setState("a", "ended", null, T0 + STALE_MS);
  p.heartbeat("a", T0 + STALE_MS + 1);
  expect(p.live(T0 + STALE_MS + 1)).toEqual([]);
  // The same conversation, resumed.
  p.register(session("a"), T0 + STALE_MS + 2);
  expect(p.live(T0 + STALE_MS + 2)[0]?.state).toBe("idle");
  p.prune(T0 + 48 * 3_600_000);
  expect(p.live(0)).toEqual([]);
  p.close();
});

test("state, tool, activity, focus and a new id", () => {
  const p = opened();
  p.register(session("a", { launch: "x", instance: 2 }), T0);
  p.setState("a", "working", "Bash", T0 + 1);
  p.setActivity("a", "  Fixed\tthe resize\nand more", T0 + 2);
  p.setState("a", "waiting", null, T0 + 3);
  expect(p.live(T0 + 3)[0]).toMatchObject({
    state: "waiting",
    tool: "Bash",
    activity: "Fixed the resize",
    instance: 2,
  });
  p.setFocus("a", { projectId: 2, focus: "E-3", worksOn: null });
  expect(p.live(T0 + 3)[0]).toMatchObject({ projectId: 2, focus: "E-3", worksOn: null });
  p.rename("a", "b");
  expect(p.live(T0 + 3).map(({ id, launch }) => [id, launch])).toEqual([["b", "x"]]);
  p.close();
});

test("other sessions that touched an entry are named, newest first", () => {
  const p = opened();
  for (const id of ["me", "a", "b"]) p.register(session(id), T0);
  p.setKbRecent("me", [{ id: 4, rev: 1, at: T0 }]);
  p.setKbRecent("a", [{ id: 4, rev: 1, at: T0 + 1 }]);
  p.setKbRecent("b", [
    { id: 9, rev: 1, at: T0 + 9 },
    { id: 4, rev: 2, at: T0 + 5 },
  ]);
  expect(p.kbTouchedElsewhere("me", 4, T0, T0).map(({ id }) => id)).toEqual(["b", "a"]);
  expect(p.kbTouchedElsewhere("me", 4, T0 + 3, T0).map(({ id }) => id)).toEqual(["b"]);
  expect(parseKbRecent("4:3:17,x,9:1:")).toEqual([{ id: 4, rev: 3, at: 17 }]);
  p.close();
});

test("a file from an earlier version gains its columns, one under another key is replaced", () => {
  const dir = tempDir();
  const old = connect(path.join(dir, PRESENCE_FILE), key, { create: true });
  old.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, project_id INTEGER NOT NULL, focus TEXT, launch TEXT,
    started_at INTEGER NOT NULL, activity_at INTEGER NOT NULL, alive_at INTEGER NOT NULL, state TEXT NOT NULL,
    tool TEXT, activity TEXT, ended_at INTEGER) STRICT`);
  old.exec(`INSERT INTO sessions VALUES ('a', 1, 'T-1', NULL, ${T0}, ${T0}, ${T0}, 'idle', NULL, NULL, NULL)`);
  old.close();
  const p = opened(dir);
  expect(p.live(T0)[0]).toMatchObject({ id: "a", instance: null, worksOn: "T-1" });
  p.close();

  const other = new Presence(dir, Key.fromHex("cd".repeat(32)) as Key);
  expect(other.live(T0)).toEqual([]);
  other.close();
});

test("processes that make the file at the same moment all register", async () => {
  const dir = tempDir();
  const script = path.join(import.meta.dirname, "..", "node_modules", ".cache", `presence-${process.pid}.cjs`);
  await build({
    stdin: {
      contents: `import { Presence } from "./src/core/presence.ts"; import { Key } from "./src/core/keys.ts";
        const p = new Presence(process.argv[2], Key.fromHex("${"ab".repeat(32)}"));
        p.register({ id: process.argv[3], projectId: 1, focus: null, worksOn: null, launch: null, instance: null }, ${T0});
        p.close();`,
      resolveDir: path.join(import.meta.dirname, ".."),
    },
    outfile: script,
    bundle: true,
    platform: "node",
    loader: { ".sql": "text" },
    logLevel: "error",
  });
  const ids = ["a", "b", "c", "d", "e", "f"];
  try {
    await Promise.all(ids.map((id) => promisify(execFile)(process.execPath, [script, dir, id])));
  } finally {
    fs.rmSync(script, { force: true });
  }
  const p = opened(dir);
  expect(
    p
      .live(T0)
      .map(({ id }) => id)
      .sort(),
  ).toEqual(ids);
  p.close();
}, 20_000);

test("an open gives up on a process that holds the lock, instead of freezing the window", () => {
  const dir = tempDir();
  withInitLock(dir, () => {
    const from = Date.now();
    expect(() => new Presence(dir, key, 100)).toThrow(/locked/);
    expect(Date.now() - from).toBeLessThan(2_000);
  });
});

test("activity and tool names are short and plain", () => {
  expect(activityLine(" one  two\nthree")).toBe("one two");
  expect([...activityLine("é".repeat(300))]).toHaveLength(ACTIVITY_CHARS);
  expect(shortTool("Bash")).toBe("Bash");
  expect(shortTool("mcp__plugin_acta_acta__log")).toBe("acta log");
  expect(shortTool("mcp__github__search")).toBe("github search");
  // biome-ignore lint/suspicious/noTemplateCurlyInString: what Claude Code leaves when it knows no name
  expect(shortTool("${tool_name}")).toBeNull();
  expect(shortTool(" ")).toBeNull();
});
