/** The copy of the packaged CLI, as Windows makes it: its PATH is edited by PowerShell, which may be blocked. */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { exportCliInBackground } from "../src/main/cli-export.ts";
import { tempDir } from "./helpers.ts";

const at = vi.hoisted(() => ({ root: "", blocked: true, runs: 0 }));
vi.mock("electron", () => ({ app: { getVersion: () => "1.2.3" } }));
vi.mock("../src/main/log.ts", () => ({ log: () => {}, errorKind: () => "error" }));
vi.mock("../src/core/paths.ts", async (original) => ({
  ...(await original<object>()),
  currentOs: "windows",
  cliRoot: () => at.root,
}));
// Never the real one: it would edit the PATH of this computer.
vi.mock("node:child_process", async (original) => ({
  ...(await original<object>()),
  execFileSync: () => {
    at.runs++;
    if (at.blocked) throw new Error("blocked by the administrator");
  },
}));

const { resourcesPath } = process;
let bin: string;
beforeEach(() => {
  const home = tempDir();
  Object.assign(at, { root: path.join(home, "cli"), blocked: true, runs: 0 });
  bin = path.join(at.root, "bin");
  fs.mkdirSync(path.join(home, "resources", "cli"), { recursive: true });
  fs.writeFileSync(path.join(home, "resources", "cli", "acta.exe"), "the new one");
  Object.assign(process, { resourcesPath: path.join(home, "resources") });
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "acta.exe"), "the old one");
});
afterEach(() => {
  Object.assign(process, { resourcesPath });
});

test.each([true, false])("an export ends, and is not done again (PowerShell blocked: %s)", async (blocked) => {
  at.blocked = blocked;
  await exportCliInBackground();
  expect(fs.readFileSync(path.join(bin, "acta.exe"), "utf8")).toBe("the new one");
  // Nothing set aside is left: each is over 100 MB.
  expect(fs.readdirSync(bin).sort()).toEqual(["acta.exe", "version.txt"]);
  await exportCliInBackground();
  expect(at.runs).toBe(1);
});
