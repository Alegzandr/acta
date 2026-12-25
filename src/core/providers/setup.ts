/**
 * Acta in Codex and in Gemini (ADR 0023): their own commands install the
 * plugin and take it out, so no settings file of theirs is touched here. Every
 * step looks before it acts, as `../claude/setup.ts` does.
 */
import fs from "node:fs";
import type { SetupCheck } from "../../shared/agent-setup.ts";
import { ABOUT } from "../../shared/providers.ts";
import { PLUGIN, type PluginSource } from "../claude/plugin.ts";
import { isFile } from "../claude/program.ts";
import { NotInstalled, type Step, step } from "../claude/setup.ts";
import { invalid } from "../error.ts";
import { areOtherFilesCurrent, type Other, otherRoot, writeOtherPlugin } from "./plugin.ts";

export interface OtherSetup extends PluginSource {
  agent: Other;
  /** Runs the agent's command: its output, or a refusal with what it said. */
  run(args: string[]): Promise<string>;
}

const PLUGIN_ID = `${PLUGIN}@${PLUGIN}`;

const COMMANDS: Record<Other, { list: string[]; add(root: string): string[][]; remove: string[] }> = {
  codex: {
    list: ["plugin", "list", "--json"],
    add: (root) => [
      ["plugin", "marketplace", "add", root, "--json"],
      ["plugin", "add", PLUGIN_ID, "--json"],
    ],
    remove: ["plugin", "remove", PLUGIN_ID, "--json"],
  },
  gemini: {
    list: ["plugin", "list", "--json"],
    add: (root) => [["plugin", "install", root]],
    remove: ["plugin", "uninstall", PLUGIN],
  },
};

const MARKET_REMOVE = ["plugin", "marketplace", "remove", PLUGIN, "--json"];
/** Codex says it at any depth of its list. */
const hasMarket = async ({ agent, run }: OtherSetup): Promise<boolean> =>
  agent === "codex" &&
  new RegExp(`"name"\\s*:\\s*"${PLUGIN}"`).test(await run(["plugin", "marketplace", "list", "--json"]));

type State = "absent" | "current" | "outdated";

/** Each says its plugins in its own shape: the first object that has our name and a version. */
export function installedVersion(text: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalid("unexpected output; update it");
  }
  const look = (at: unknown): string | null => {
    if (Array.isArray(at)) return at.map(look).find((found) => found !== null) ?? null;
    if (typeof at !== "object" || at === null) return null;
    const one = at as Record<string, unknown>;
    const ours = one.id === PLUGIN_ID || one.pluginId === PLUGIN_ID || one.name === PLUGIN;
    if (ours && one.installed !== false) return typeof one.version === "string" ? one.version : "";
    return look(Object.values(one).filter((inner) => typeof inner === "object"));
  };
  return look(value);
}

async function pluginState({ agent, run, version }: OtherSetup): Promise<State> {
  const installed = await run(COMMANDS[agent].list).then(installedVersion);
  if (installed === null) return "absent";
  return installed === version ? "current" : "outdated";
}

export async function installOther(setup: OtherSetup): Promise<Step[]> {
  const { agent, dataDir, run } = setup;
  const files = await step("plugin files", () => {
    const written = writeOtherPlugin(setup, agent);
    return written === 0 ? "up to date" : `${written} written`;
  });
  if (!files.ok) return [files];
  // Installed whatever was there: it holds a copy, which may be of older files.
  const plugin = await step("plugin", async () => {
    const [last = [], ...before] = COMMANDS[agent].add(otherRoot(dataDir, agent)).reverse();
    // Refused when the marketplace is there already, from an older place maybe: the last one tells.
    for (const args of before) {
      await run(args).catch(async () => {
        await run(MARKET_REMOVE);
        await run(args);
      });
    }
    await run(last);
    return "installed";
  });
  return [files, plugin];
}

/** Changes nothing. */
export async function checkOther(setup: OtherSetup): Promise<Step[]> {
  const row = (name: string, ok: boolean, yes: string, no: string): Step => ({ name, ok, detail: ok ? yes : no });
  return [
    row("executable", await isFile(setup.exe), "found", "missing: open Acta once"),
    row("plugin files", areOtherFilesCurrent(setup, setup.agent), "up to date", "missing or outdated"),
    await step("plugin", async () => {
      const state = await pluginState(setup);
      if (state === "current") return "installed";
      throw invalid(state === "absent" ? "not installed" : `outdated: run acta setup --for ${setup.agent}`);
    }),
  ];
}

/** After an update of Acta: only where it is installed already. */
export async function refreshOther(setup: OtherSetup): Promise<boolean> {
  const state = await pluginState(setup);
  if (state === "absent" || (state === "current" && areOtherFilesCurrent(setup, setup.agent))) return false;
  await installOther(setup);
  return true;
}

export async function removeOther(setup: OtherSetup): Promise<Step[]> {
  const { agent, dataDir, run } = setup;
  const plugin = await step("plugin", async () => {
    const state = await pluginState(setup).catch((error) =>
      error instanceof NotInstalled ? ("no program" as const) : ("current" as const),
    );
    // Without the agent there is nothing to take the plugin out of.
    if (state === "no program") return "not installed";
    const installed = state !== "absent";
    if (installed) await run(COMMANDS[agent].remove);
    // Asked even without the plugin: an earlier removal may have stopped between the two.
    const market = await hasMarket(setup);
    if (market) await run(MARKET_REMOVE);
    return installed || market ? "uninstalled" : "not installed";
  });
  const files = await step("plugin files", () => {
    if (!plugin.ok) throw invalid(`kept until ${ABOUT[agent].name} lets go of them`);
    fs.rmSync(otherRoot(dataDir, agent), { recursive: true, force: true });
    return "removed";
  });
  return [plugin, files];
}

/** As Settings shows it: the two have no rules of their own to add. */
export function otherCheck(steps: Step[]): SetupCheck {
  const ok = (...names: string[]) => names.every((name) => steps.some((one) => one.name === name && one.ok));
  return { files: ok("executable", "plugin files"), plugin: ok("plugin"), rule: ok("plugin") };
}
