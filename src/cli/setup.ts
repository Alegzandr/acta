/** `acta setup`: what `src/core/claude/setup.ts` does, on this computer. */
import fs from "node:fs";
import path from "node:path";
import { claudeConfigDir } from "../core/claude/launch.ts";
import {
  check,
  install,
  pluginStep,
  remove,
  runAgent,
  runClaude,
  type Step,
  stepsJson,
  stepsText,
} from "../core/claude/setup.ts";
import { invalid } from "../core/error.ts";
import { exportedCli } from "../core/paths.ts";
import { type Other, writeOtherPlugin } from "../core/providers/plugin.ts";
import { checkOther, installOther, type OtherSetup, removeOther } from "../core/providers/setup.ts";
import { refreshLinkIndex } from "../core/store/folders.ts";
import { ABOUT, type Provider } from "../shared/providers.ts";
import { type Cli, type Command, command, Failed, FOR, providerOf, Usage } from "./cli.ts";
import { restoreFolders } from "./folders.ts";
import { prereqSteps } from "./prereqs.ts";

const isDevelopment = () => process.env.ACTA_DEV_KEY_FILE === "1";

/** The exported one stays where it is across updates (ADR 0004). */
function executable(): string {
  const exported = exportedCli();
  return !isDevelopment() && fs.existsSync(exported) ? exported : process.execPath;
}

async function run(
  cli: Cli,
  agent: Provider,
  options: Record<
    "check" | "remove" | "no-allow" | "no-statusline" | "files-only" | "no-prereqs" | "ask-fill",
    boolean
  >,
): Promise<Step[]> {
  const source = { dataDir: cli.dataDir(), exe: executable(), version: cli.version };
  if (agent !== "claude") return runOther({ ...source, agent, run: (args) => runAgent(agent, args) }, options);
  if (options["files-only"]) return [await pluginStep(source)];
  if (isDevelopment() && !process.env.CLAUDE_CONFIG_DIR) {
    throw invalid(
      "acta setup with ACTA_DEV_KEY_FILE needs CLAUDE_CONFIG_DIR, so that development data is never registered in your own Claude Code",
    );
  }
  const setup = { ...source, claudeDir: path.resolve(claudeConfigDir()), claude: runClaude };
  if (options.check) {
    const [tools, own] = await Promise.all([options["no-prereqs"] ? [] : prereqSteps(), check(setup)]);
    return [...tools, ...own, linkIndexStep(cli)];
  }
  if (!options.remove) {
    return install(setup, {
      rules: !options["no-allow"],
      statusLine: !options["no-statusline"],
      askFill: options["ask-fill"],
    });
  }
  const steps = await remove(setup);
  const store = cli.existingStore();
  const restored = store && (await restoreFolders(store));
  return restored ? [...steps, { name: "auto memory", ok: true, detail: restored }] : steps;
}

/** Where Codex keeps what it is set up with. Gemini has no such choice. */
const OWN_HOME: Record<Other, string | null> = { codex: "CODEX_HOME", gemini: null };

async function runOther(
  setup: OtherSetup,
  options: Record<"check" | "remove" | "files-only" | "no-prereqs", boolean>,
): Promise<Step[]> {
  const { agent } = setup;
  if (options["files-only"]) {
    const written = writeOtherPlugin(setup, agent);
    return [{ name: "plugin files", ok: true, detail: written === 0 ? "up to date" : `${written} written` }];
  }
  const own = OWN_HOME[agent];
  if (isDevelopment() && !(own ? process.env[own] : process.env.ACTA_DEV_AGENTS)) {
    throw invalid(
      `acta setup with ACTA_DEV_KEY_FILE needs ${own ?? "ACTA_DEV_AGENTS and a HOME of its own"}, so that development data is never registered in your own ${ABOUT[agent].name}`,
    );
  }
  if (options.check) {
    const [tools, steps] = await Promise.all([options["no-prereqs"] ? [] : prereqSteps(agent), checkOther(setup)]);
    return [...tools, ...steps];
  }
  return options.remove ? removeOther(setup) : installOther(setup);
}

function linkIndexStep(cli: Cli): Step {
  const name = "link index";
  const store = cli.existingStore();
  if (!store) return { name, ok: true, detail: "no database yet: nothing linked" };
  return refreshLinkIndex(store)
    ? { name, ok: true, detail: "up to date" }
    : { name, ok: false, detail: "cannot write the pre-check file: hooks may miss linked folders" };
}

export const SETUP: Command = command({
  about:
    "Install Acta in an agent, Claude Code unless --for says another: plugin, MCP server, hooks, skills, the rules that allow its tools and those that deny its data files",
  options: {
    check: { type: "flag", about: "Report each step without changing anything" },
    remove: { type: "flag", about: "Undo what setup did" },
    undo: { type: "flag", about: "The same as --remove" },
    "no-allow": { type: "flag", about: "Do not add the allow and deny rules to Claude Code's settings.json" },
    "no-statusline": { type: "flag", about: "Do not set Acta's status line (plan usage) in Claude Code" },
    "ask-fill": { type: "flag", about: "Have Claude Code ask before every bulk import call (/acta:init)" },
    "files-only": { type: "flag", about: "Only write the plugin's files; nothing in Claude Code is changed" },
    "no-prereqs": {
      type: "flag",
      about: "With --check: leave out the tools that Claude Code needs (claude, signed in, git, gh)",
    },
    json: { type: "flag", about: "Structured output" },
    ...FOR,
  },
  async run(cli, _, { json, undo, for: named, ...given }) {
    const agent = providerOf({ for: named }) ?? "claude";
    const options = { ...given, remove: given.remove || undo };
    const modes = ["check", "remove", "files-only"] as const;
    if (modes.filter((mode) => options[mode]).length > 1)
      throw new Usage("--check, --remove and --files-only exclude each other");
    if (options["no-prereqs"] && !options.check) throw new Usage("--no-prereqs goes with --check");
    if (options["ask-fill"] && modes.some((mode) => options[mode]))
      throw new Usage("--ask-fill goes with none of --check, --remove and --files-only");
    const steps = await run(cli, agent, options);
    cli.print(json ? stepsJson(steps) : stepsText(steps));
    if (steps.some(({ ok }) => !ok)) throw new Failed();
    if (!json && !options.check && !options.remove && !options["files-only"]) {
      cli.print(
        `Acta is set up. Link a repository with \`acta link\` in it, then start a new ${ABOUT[agent].name} session there. Undo with \`acta setup --remove${agent === "claude" ? "" : ` --for ${agent}`}\`.`,
      );
      if (agent === "codex") cli.print("Codex runs Acta's hooks once you trust them: type /hooks in it.");
    }
  },
});
