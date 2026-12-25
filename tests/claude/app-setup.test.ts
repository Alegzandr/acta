/** The setup as the app runs and shows it. */
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { type Setup, type Step, setupCheck } from "../../src/core/claude/setup.ts";
import { invalid } from "../../src/core/error.ts";
import { addFolder } from "../../src/core/store/folders.ts";
import { createProject } from "../../src/core/store/records.ts";
import { AgentSetups, type AgentWork, claudeWork } from "../../src/main/agent-setup.ts";
import {
  claudeStatus,
  NOT_CHECKED,
  type SetupState,
  type SetupStates,
  setupStatus,
} from "../../src/shared/agent-setup.ts";
import { openStore, tempDir } from "../helpers.ts";

const steps = (done: Record<string, boolean>): Step[] =>
  Object.entries(done).map(([name, ok]) => ({ name, ok, detail: "" }));

test("the three lines come from the steps of the check", () => {
  const all = { executable: true, "plugin files": true, marketplace: true, plugin: true, "allow rule": true };
  expect(setupCheck(steps(all))).toEqual({ files: true, plugin: true, rule: true });
  expect(setupCheck(steps({ ...all, "plugin files": false, plugin: false }))).toEqual({
    ...{ files: false, plugin: false, rule: true },
  });
  // A step that is not in the report is not done.
  expect(setupCheck([])).toEqual({ files: false, plugin: false, rule: false });
});

test("the status claims nothing that was not checked", () => {
  const done = { files: true, plugin: true, rule: true };
  expect(setupStatus({ checked: false, check: null })).toBe("pending");
  expect(setupStatus({ checked: true, check: null })).toBe("unknown");
  expect(setupStatus({ checked: true, check: { ...done, rule: false } })).toBe(2);
  expect(setupStatus({ checked: true, check: done })).toBe("ready");
  expect(claudeStatus(null, true)).toBe("not_set_up");
  expect(claudeStatus({ ...done, rule: false }, true)).toBe("not_set_up");
  expect(claudeStatus(done, false)).toBe("no_folder");
  expect(claudeStatus(done, true)).toBe("ready");
  expect(claudeStatus(done, null)).toBe("ready");
});

/** A `claude` that has nothing installed and installs nothing. */
function made(claude: Setup["claude"] = async () => "[]") {
  const home = tempDir();
  const store = openStore();
  const setup: Setup = {
    ...{ dataDir: path.join(home, "data"), claudeDir: path.join(home, ".claude"), claude },
    ...{ exe: path.join(home, "acta"), version: "1.2.3" },
  };
  fs.writeFileSync(setup.exe, "");
  const states: SetupState[] = [];
  const options = {
    work: () => claudeWork(store, setup) as AgentWork | null,
    agents: () => ["claude"] as const,
    changed: ({ claude }: SetupStates) => claude && states.push(claude),
  };
  const app = new AgentSetups(options);
  return { home, store, setup, states, options, app, now: () => app.states.claude ?? NOT_CHECKED };
}

test("installs, turns Claude Code's memory off in the project's folders alone, and removes both", async () => {
  const { home, store, setup, app, now } = made();
  const folderOf = (title: string) => {
    const folder = path.join(home, title);
    fs.mkdirSync(folder);
    const id = createProject(store, { title }, "human");
    addFolder(store, { owner: { level: "project", id }, path: folder }, "human");
    return { id, local: path.join(folder, ".claude", "settings.local.json") };
  };
  const [atelier, other] = [folderOf("Atelier"), folderOf("Other")];
  await app.install("claude", atelier.id);
  expect(JSON.parse(fs.readFileSync(atelier.local, "utf8"))).toMatchObject({ autoMemoryEnabled: false });
  expect(fs.existsSync(other.local)).toBe(false);
  expect(now()).toMatchObject({ checked: true, busy: false, cli: setup.exe });
  // This claude says that nothing is installed.
  expect(now().check).toEqual({ files: true, plugin: false, rule: true });

  await app.remove("claude");
  expect(fs.existsSync(atelier.local)).toBe(false);
  expect(now().check).toEqual({ files: false, plugin: false, rule: false });
  store.close();
});

test("checks asked for together run once, and a refusal still ends", async () => {
  let calls = 0;
  const { store, states, app, now } = made(async () => {
    calls++;
    throw invalid("claude said no");
  });
  await Promise.all([app.check(), app.check()]);
  expect(calls).toBe(2);
  expect(states.map(({ busy }) => busy)).toEqual([true, false]);
  expect(now().check).toEqual({ files: false, plugin: false, rule: false });
  // Too soon after the last one.
  app.focused();
  expect(now().busy).toBe(false);
  store.close();
});

test("nothing is touched where this Acta may not", async () => {
  const { store, options } = made();
  const app = new AgentSetups({ ...options, work: () => null });
  await app.install("claude", null);
  expect(app.states.claude).toEqual({ check: null, checked: true, busy: false, cli: null });
  store.close();
});
