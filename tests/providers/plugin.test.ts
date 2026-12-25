/** The plugins for Codex and Gemini, and the setup that installs them, with a made-up command of theirs. */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { type PluginSource, SKILLS } from "../../src/core/claude/plugin.ts";
import { NotInstalled } from "../../src/core/claude/setup.ts";
import { invalid } from "../../src/core/error.ts";
import {
  areOtherFilesCurrent,
  type Other,
  otherFiles,
  otherPluginDir,
  otherRoot,
  skillFor,
} from "../../src/core/providers/plugin.ts";
import {
  checkOther,
  installedVersion,
  installOther,
  type OtherSetup,
  refreshOther,
  removeOther,
} from "../../src/core/providers/setup.ts";
import { tempDir } from "../helpers.ts";

const OTHERS: Other[] = ["codex", "gemini"];

function source(): PluginSource {
  const dir = tempDir();
  const exe = path.join(dir, "acta");
  fs.writeFileSync(exe, "");
  return { dataDir: path.join(dir, "data"), exe, version: "1.2.3" };
}

describe.each(OTHERS)("the plugin for %s", (agent) => {
  test("its skills say nothing that only holds for Claude Code", () => {
    for (const [name, text] of Object.entries(SKILLS)) {
      const said = skillFor(agent, name, text);
      expect(said, name).not.toMatch(/Claude|CLAUDE|\/acta:|\$ARGUMENTS|disable-model-invocation/);
      expect(said.startsWith("---\n"), name).toBe(true);
    }
    expect(() => skillFor(agent, "triage", "another text")).toThrow("no longer says");
  });

  test("every server and hook says which agent it serves", () => {
    const from = source();
    const files = otherFiles(from, agent);
    const read = (...parts: string[]) =>
      JSON.parse(files.get(path.join(otherPluginDir(from.dataDir, agent), ...parts)) ?? "null");
    const { mcpServers } = agent === "codex" ? read(".mcp.json") : read("mcp_config.json");
    expect(Object.keys(mcpServers)).toContain("acta");
    for (const { command, args } of Object.values<{ command: string; args: string[] }>(mcpServers)) {
      expect(command).toBe(from.exe);
      expect(args.slice(-2)).toEqual(["--for", agent]);
    }
    const hooks = JSON.stringify(agent === "codex" ? read("hooks", "hooks.json") : read("hooks.json"));
    const commands = [...hooks.matchAll(/ hook [\w-]+ --for (\w+)/g)].map(([, whose]) => whose);
    expect(commands.length).toBeGreaterThan(2);
    expect(new Set(commands)).toEqual(new Set([agent]));
    // The user trusts them by their hash: an update must not ask again.
    expect(hooks).not.toContain(from.version);
  });
});

/** Its plugins in memory: it copies one when it installs it, as both do. */
class FakeAgent {
  installed: string | null = null;
  market: string | null = null;
  calls: string[] = [];
  failing = false;
  /** Its program is not on the computer. */
  missing = false;
  /** Its marketplace cannot be taken out. */
  stuck = false;
  readonly setup: OtherSetup;

  constructor(agent: Other) {
    const from = source();
    this.setup = { ...from, agent, run: this.#run };
  }

  #run = async (args: string[]): Promise<string> => {
    const call = args.join(" ");
    if (this.missing) throw new NotInstalled(this.setup.agent);
    if (this.failing) throw invalid("no");
    if (call === "plugin marketplace list --json") {
      return JSON.stringify({ marketplaces: this.market ? [{ name: "acta", root: this.market }] : [] }, null, 2);
    }
    if (call === "plugin list --json") {
      const ours = { pluginId: "acta@acta", name: "acta", version: this.installed, installed: this.installed !== null };
      return JSON.stringify({ installed: [{ name: "other", version: "9" }, ...(this.installed ? [ours] : [])] });
    }
    this.calls.push(call.replace(otherRoot(this.setup.dataDir, this.setup.agent), "ROOT"));
    if (call.startsWith("plugin marketplace add")) {
      if (this.market) throw invalid("already there");
      this.market = args[3] ?? null;
    } else if (call.startsWith("plugin marketplace remove")) {
      if (this.stuck) throw invalid("busy");
      this.market = null;
    }
    if (/^plugin (add|install)/.test(call)) this.installed = this.setup.version;
    else if (/^plugin (remove|uninstall)/.test(call)) this.installed = null;
    return "";
  };
}
const failed = (steps: { name: string; ok: boolean }[]) => steps.filter(({ ok }) => !ok).map(({ name }) => name);

test.each(OTHERS)("%s is set up, checked, brought up to date and left as it was", async (agent) => {
  const fake = new FakeAgent(agent);
  const { setup } = fake;
  expect(failed(await checkOther(setup))).toEqual(["plugin files", "plugin"]);
  expect(await refreshOther(setup)).toBe(false);
  expect(fake.calls).toEqual([]);

  expect(failed(await installOther(setup))).toEqual([]);
  expect(failed(await checkOther(setup))).toEqual([]);
  expect(failed(await installOther(setup))).toEqual([]);
  expect(await refreshOther(setup)).toBe(false);

  const newer = { ...setup, version: "1.3.0" };
  expect(failed(await checkOther(newer))).toEqual(["plugin files", "plugin"]);
  fake.setup.version = "1.3.0";
  expect(await refreshOther(newer)).toBe(true);
  expect(areOtherFilesCurrent(newer, agent)).toBe(true);

  // What it still uses stays.
  fake.failing = true;
  expect(failed(await removeOther(newer))).toEqual(["plugin", "plugin files"]);
  expect(areOtherFilesCurrent(newer, agent)).toBe(true);
  fake.failing = false;
  expect(failed(await removeOther(newer))).toEqual([]);
  expect(fake.installed).toBe(null);
  expect(fs.existsSync(otherRoot(setup.dataDir, agent))).toBe(false);
});

test.each(OTHERS)("%s can be turned off without its program", async (agent) => {
  const fake = new FakeAgent(agent);
  fake.missing = true;
  expect(failed(await installOther(fake.setup))).toEqual(["plugin"]);
  expect(failed(await removeOther(fake.setup))).toEqual([]);
  expect(fs.existsSync(otherRoot(fake.setup.dataDir, agent))).toBe(false);
});

test("a removal that stopped halfway is finished by the next one", async () => {
  const fake = new FakeAgent("codex");
  await installOther(fake.setup);
  fake.stuck = true;
  expect(failed(await removeOther(fake.setup))).toEqual(["plugin", "plugin files"]);
  expect(fake.installed).toBe(null);
  fake.stuck = false;
  expect(failed(await removeOther(fake.setup))).toEqual([]);
  expect(fake.market).toBe(null);
});

test("the version of the plugin is found in either list", () => {
  expect(installedVersion('{"installed":[{"pluginId":"acta@acta","version":"1.2.3","installed":true}]}')).toBe("1.2.3");
  expect(installedVersion('[{"name":"acta","version":"1.2.3"}]')).toBe("1.2.3");
  expect(installedVersion('{"plugins":{"x":{"name":"acta"}}}')).toBe("");
  expect(installedVersion('{"available":[{"pluginId":"acta@acta","version":"1","installed":false}]}')).toBe(null);
  expect(installedVersion("[]")).toBe(null);
  expect(() => installedVersion("Error: old version")).toThrow("unexpected output");
});
