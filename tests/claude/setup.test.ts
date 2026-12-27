/** `acta setup` with a made-up `claude`, the plugin it writes, the status line and the plan's usage. */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { joined, lineFor } from "../../src/cli/statusline.ts";
import { isPluginCurrent, pluginDir, pluginRoot, writePlugin } from "../../src/core/claude/plugin.ts";
import {
  ALLOW_RULES,
  ASK_FILL_RULE,
  check,
  install,
  NotInstalled,
  remove,
  type Setup,
  type Step,
} from "../../src/core/claude/setup.ts";
import { isActaStatusLine, readRecord, saveRecord, statusLineCommand } from "../../src/core/claude/status-line.ts";
import { isPast, limitsIn, readUsage, recordUsage, usageText } from "../../src/core/claude/usage.ts";
import { invalid } from "../../src/core/error.ts";
import { currentOs } from "../../src/core/paths.ts";
import { tempDir } from "../helpers.ts";

/** Its marketplaces and plugins in memory, as `claude plugin ... --json` lists them. */
class FakeClaude {
  market: string | null = null;
  plugin: string | null = null;
  calls: string[] = [];
  failing = false;

  run = async (args: string[]): Promise<string> => {
    const call = args.join(" ");
    if (this.failing) throw invalid("claude said no");
    if (!args.includes("list")) this.calls.push(call.replace(this.market ?? "\0", "ROOT"));
    if (call.startsWith("plugin marketplace list")) {
      return JSON.stringify(this.market ? [{ name: "acta", source: "directory", path: this.market }] : []);
    }
    if (call.startsWith("plugin list")) {
      return JSON.stringify(this.plugin ? [{ id: "acta@acta", scope: "user", readFromFolder: this.plugin }] : []);
    }
    if (call.startsWith("plugin marketplace add")) this.market = args[3] ?? null;
    else if (call.startsWith("plugin marketplace remove")) this.market = null;
    else if (call.startsWith("plugin install")) this.plugin = path.join(this.market ?? "", "plugins", "acta");
    else if (call.startsWith("plugin uninstall")) this.plugin = null;
    return "";
  };
}

let claude: FakeClaude;
let setup: Setup;
let settings: string;
beforeEach(() => {
  claude = new FakeClaude();
  const home = tempDir();
  setup = {
    ...{ dataDir: path.join(home, "data"), claudeDir: path.join(home, ".claude"), claude: claude.run },
    ...{ exe: path.join(home, "bin", "acta"), version: "1.2.3" },
  };
  fs.mkdirSync(setup.claudeDir);
  fs.mkdirSync(path.dirname(setup.exe));
  fs.writeFileSync(setup.exe, "");
  settings = path.join(setup.claudeDir, "settings.json");
});
const all = { rules: true, statusLine: true };
const read = () => JSON.parse(fs.readFileSync(settings, "utf8"));
const step = (steps: Step[], name: string) => steps.find((s) => s.name === name);
const failed = (steps: Step[]) => steps.filter(({ ok }) => !ok).map(({ name }) => name);

describe("setup", () => {
  test("takes nothing out of a computer without Claude Code, and says it went well", async () => {
    const none = async (): Promise<string> => {
      throw new NotInstalled("claude");
    };
    expect(failed(await remove({ ...setup, claude: none }))).toEqual([]);
    expect(fs.existsSync(settings)).toBe(false);
    // One that is there and does not answer may still hold the plugin.
    claude.failing = true;
    expect(failed(await remove(setup))).toContain("plugin");
  });

  test("installs once, checks clean, and takes out all it made", async () => {
    expect(failed(await check(setup))).toContain("plugin");
    expect(failed(await install(setup, all))).toEqual([]);
    expect(failed(await check(setup))).toEqual([]);
    expect(read().permissions.allow).toEqual(ALLOW_RULES);
    expect(read().permissions.deny.join()).toContain("acta.key");
    const before = fs.readFileSync(settings, "utf8");
    claude.calls = [];
    expect(failed(await install(setup, all))).toEqual([]);
    expect(claude.calls).toEqual([]);
    expect(fs.readFileSync(settings, "utf8")).toBe(before);

    expect(failed(await remove(setup))).toEqual([]);
    expect(fs.readdirSync(setup.claudeDir)).toEqual([]);
    expect(fs.existsSync(pluginRoot(setup.dataDir))).toBe(false);
    expect([claude.market, claude.plugin]).toEqual([null, null]);
  });

  test("asks before a fill only when told to, and takes that out with the rest", async () => {
    const mine = { permissions: { ask: ["Bash(git push *)"] }, model: "opus" };
    fs.writeFileSync(settings, JSON.stringify(mine));
    const askFill = async () => step(await install(setup, { ...all, askFill: true }), "ask rule")?.detail;
    await install(setup, all);
    expect(read().permissions.ask).toEqual(["Bash(git push *)"]);
    expect(await askFill()).toContain("added");
    expect(await askFill()).toBe("already present");
    // Setup again without the flag leaves it, and still knows it.
    await install(setup, all);
    expect(read().permissions.ask).toContain(ASK_FILL_RULE);
    await remove(setup);
    expect(read()).toEqual(mine);

    // One the user wrote is theirs.
    const own = { permissions: { ask: [ASK_FILL_RULE] } };
    fs.writeFileSync(settings, JSON.stringify(own));
    expect(await askFill()).toBe("already present");
    await remove(setup);
    expect(read()).toEqual(own);

    // A file made for it goes with it.
    fs.rmSync(settings);
    await install(setup, { rules: false, statusLine: false, askFill: true });
    expect(read().permissions.ask).toEqual([ASK_FILL_RULE]);
    await remove(setup);
    expect(fs.existsSync(settings)).toBe(false);
  });

  test("gives the user's settings back as they were, their status line included", async () => {
    const statusLine = { type: "command", command: "echo mine", padding: 2 };
    const user = { model: "haiku", permissions: { allow: ["Bash(ls)", ALLOW_RULES[0]] }, statusLine };
    const text = `${JSON.stringify(user, null, 2)}\n`;
    fs.writeFileSync(settings, text);
    await install(setup, all);
    expect(read().statusLine).toMatchObject({ padding: 2, command: statusLineCommand(setup.exe) });
    expect(read().permissions.allow).toHaveLength(ALLOW_RULES.length + 1);
    await remove(setup);
    expect(fs.readFileSync(settings, "utf8")).toBe(text);
    expect(fs.readdirSync(setup.claudeDir)).toEqual(["settings.json"]);
  });

  test("knows the user's status line even when it dies just after changing the settings", async () => {
    const statusLine = { type: "command", command: "echo mine" };
    fs.writeFileSync(settings, JSON.stringify({ statusLine }));
    const rename = fs.renameSync;
    const kept: unknown[] = [];
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (to === settings) kept.push(readRecord(setup.dataDir).statusline_original);
      rename(from, to);
    });
    try {
      await install(setup, { rules: false, statusLine: true });
    } finally {
      spy.mockRestore();
    }
    expect(kept).toEqual([statusLine]);
  });

  test("leaves a status line that the user changed since", async () => {
    await install(setup, all);
    fs.writeFileSync(settings, JSON.stringify({ ...read(), statusLine: { type: "command", command: "echo new" } }));
    await remove(setup);
    expect(read()).toEqual({ statusLine: { type: "command", command: "echo new" } });
  });

  test("registers again what another folder had", async () => {
    claude.market = "/elsewhere";
    claude.plugin = "/elsewhere/plugins/acta";
    expect(step(await check(setup), "marketplace")).toMatchObject({ ok: false });
    expect(failed(await install(setup, all))).toEqual([]);
    expect(claude.market).toBe(pluginRoot(setup.dataDir));
    expect(claude.plugin).toBe(pluginDir(setup.dataDir));
  });

  test("never rewrites settings that it cannot read", async () => {
    fs.writeFileSync(settings, "{ broken");
    expect(failed(await install(setup, all))).toEqual(["allow rule", "deny rules", "status line"]);
    expect(fs.readFileSync(settings, "utf8")).toBe("{ broken");
  });

  test("reads settings with a byte order mark", async () => {
    fs.writeFileSync(settings, '\ufeff{"model": "haiku"}');
    expect(failed(await install(setup, all))).toEqual([]);
    expect(read()).toMatchObject({ model: "haiku", permissions: { allow: ALLOW_RULES } });
  });

  test("does without the rules or the status line when told to", async () => {
    await install(setup, { rules: false, statusLine: false });
    expect(fs.existsSync(settings)).toBe(false);
    expect(step(await check(setup), "status line")).toMatchObject({ ok: true });
  });

  test("says what `claude` answered, and keeps the plugin until it is unregistered", async () => {
    await install(setup, all);
    claude.failing = true;
    const steps = await remove(setup);
    expect(step(steps, "plugin")).toEqual({ name: "plugin", ok: false, detail: "claude said no" });
    expect(isPluginCurrent(setup)).toBe(true);
  });
});

test("the plugin starts the CLI by its full path, and is written again when that changes", () => {
  expect(writePlugin(setup)).toBe(10);
  expect(writePlugin(setup)).toBe(0);
  const at = (...names: string[]) => fs.readFileSync(path.join(pluginDir(setup.dataDir), ...names), "utf8");
  expect(JSON.parse(at(".mcp.json")).mcpServers.acta).toMatchObject({ command: setup.exe, args: ["mcp"] });
  expect(JSON.parse(at(".claude-plugin", "plugin.json"))).toMatchObject({ name: "acta", version: "1.2.3" });
  expect(at("hooks", "hooks.json")).toContain("pre-git");
  // Loaded in a session that uses Acta: kept short.
  expect(at("skills", "using-acta", "SKILL.md").length).toBeLessThan(10_000);
  expect(isPluginCurrent({ ...setup, version: "1.2.4" })).toBe(false);
});

describe("the status line", () => {
  const now = Date.UTC(2026, 11, 24);
  const soon = now / 1000 + 3_600;
  const status = (five: number, seven?: number) =>
    JSON.stringify({
      rate_limits: {
        five_hour: { used_percentage: five, resets_at: soon },
        ...(seven !== undefined && { seven_day: { used_percentage: seven, resets_at: soon + 86_400 } }),
      },
    });

  test("keeps the last limits seen, and leaves out a window that has reset", () => {
    const dir = path.join(tempDir(), "data");
    expect(readUsage(dir)).toBeNull();
    recordUsage(dir, limitsIn(JSON.parse(status(42.4, 18))) as never, now);
    recordUsage(dir, limitsIn(JSON.parse(status(50))) as never, now + 1);
    const usage = readUsage(dir);
    expect(usage).toMatchObject({ five_hour: { used: 50 }, seven_day: { used: 18 } });
    expect(usageText(usage as never, now)).toBe("5h 50% · 7d 18%");
    expect(usageText(usage as never, now + 7_200_000)).toBe("7d 18%");
    expect(isPast({ used: 1, resets_at: soon }, now)).toBe(false);
    expect(limitsIn({})).toBeNull();
  });

  test("names the focus, after the user's own line", async () => {
    const dir = path.join(tempDir(), "data");
    const env = { ACTA_TOPIC: "T-12" };
    expect(await lineFor(status(42), dir, env, now)).toBe("T-12 · 5h 42%");
    expect(await lineFor("not json", dir, { ACTA_EPIC: "E-3; rm" }, now)).toBe("5h 42%");
    expect(joined("a\nb", "T-1")).toBe("a  T-1\nb");
    expect([joined("", "T-1"), joined("a", "")]).toEqual(["T-1", "a"]);
  });

  test.skipIf(currentOs === "windows")(
    "runs the user's command on the same input, once, whatever its exit",
    async () => {
      const dir = path.join(tempDir(), "data");
      const wrap = (command: string) => saveRecord(dir, { statusline_original: { type: "command", command } });
      const env = { PATH: process.env.PATH };
      wrap("cat; exit 3");
      expect(await lineFor("{}", dir, env, now)).toBe("{}");
      expect(await lineFor("{}", dir, { ...env, ACTA_STATUSLINE_NESTED: "1" }, now)).toBe("");
      // One of Acta's, by any path: it would call itself.
      wrap("/old/acta statusline");
      expect(await lineFor("{}", dir, env, now)).toBe("");
      // Claude Code may stop it before the user's own command ends: the usage is there already.
      wrap(`cat "${path.join(pluginRoot(dir), "..", "usage.json")}"`);
      expect(await lineFor(status(42), dir, {}, now)).toMatch(/^\{/);
    },
  );

  test("is known as Acta's at any path, and runs in every shell", () => {
    for (const line of [
      "acta statusline",
      '"C:\\Program Files\\Acta\\acta.exe" statusline',
      "/x/acta-cli statusline",
    ]) {
      expect(isActaStatusLine(line), line).toBe(true);
    }
    for (const line of ["echo acta statusline", "acta brief", "my-acta statusline", ""]) {
      expect(isActaStatusLine(line), line).toBe(false);
    }
    expect(statusLineCommand("C:\\Acta\\acta.exe")).toBe("C:/Acta/acta.exe statusline");
    expect(statusLineCommand("/home/a b/acta")).toBe("acta statusline");
  });
});
