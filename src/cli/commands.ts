/** The commands of `acta` by name, their help, and how a run ends. */
import { refusal } from "../core/agent/agent.ts";
import { BACKUP_COMMANDS } from "./backup.ts";
import { serveBrowser } from "./browser.ts";
import { type Cli, type Command, command, Failed, FOR, providerOf, runCommand, Usage } from "./cli.ts";
import { FOLDER_COMMANDS } from "./folders.ts";
import { runHook } from "./hook.ts";
import { IMPORT_COMMANDS } from "./imports.ts";
import { KB_COMMANDS } from "./knowledge.ts";
import { RECORD_COMMANDS } from "./records.ts";
import { serveAgent } from "./server.ts";
import { SETUP } from "./setup.ts";
import { statusLine } from "./statusline.ts";
import { TRANSCRIPT_COMMANDS } from "./transcripts.ts";
import { serveVault } from "./vault.ts";

const COMMANDS: Record<string, Command> = {
  version: command({ about: "Print the version", run: (cli) => cli.print(`acta ${cli.version}`) }),
  setup: SETUP,
  ...FOLDER_COMMANDS,
  ...RECORD_COMMANDS,
  ...KB_COMMANDS,
  ...TRANSCRIPT_COMMANDS,
  ...IMPORT_COMMANDS,
  ...BACKUP_COMMANDS,
  mcp: command({
    about: "Run the MCP server on stdio (started by the agent)",
    options: FOR,
    run: (cli, _, options) => serveAgent(cli, providerOf(options) ?? "claude"),
  }),
  "mcp browser": command({
    about: "Run the MCP server of Acta's browser on stdio (started by the agent)",
    options: FOR,
    run: (cli, _, options) => serveBrowser(cli, providerOf(options) ?? "claude"),
  }),
  "mcp vault": command({
    about: "Run the MCP server of Acta's vault on stdio (started by the agent)",
    options: FOR,
    run: (cli, _, options) => serveVault(cli, providerOf(options) ?? "claude"),
  }),
  hook: command({
    about: "Run a hook of the plugin: session-start, pre-compact or pre-git (its JSON on stdin)",
    args: "<event>",
    options: FOR,
    run: runHook,
  }),
  statusline: command({ about: "Claude Code's status line (its JSON on stdin)", run: statusLine }),
};

function help(prefix = ""): string {
  const shown = Object.entries(COMMANDS).filter(([name, { hidden }]) => !hidden && name.startsWith(prefix));
  const width = Math.max(...shown.map(([name]) => name.length));
  return [
    "Acta: project tracker and scoped memory for coding agents",
    "",
    "Usage: acta [COMMAND]",
    "",
    "Commands:",
    ...shown.map(([name, { about }]) => `  ${name.padEnd(width)}  ${about}`),
    "",
    "Options:",
    "  -h, --help     Print help, or a command's: acta log --help",
    "  -V, --version  Print version",
  ].join("\n");
}

function helpOf(name: string, { about, args, options }: Command): string {
  const rows = Object.entries(options).map(([option, { value, about }]) => [
    `--${option}${value ? ` <${value}>` : ""}`,
    about,
  ]);
  const width = Math.max(0, ...rows.map(([option = ""]) => option.length));
  return [
    about,
    "",
    `Usage: ${["acta", name, args, rows.length > 0 && "[OPTIONS]"].filter(Boolean).join(" ")}`,
    ...(rows.length > 0 ? ["", "Options:", ...rows.map(([o = "", text]) => `  ${o.padEnd(width)}  ${text}`)] : []),
  ].join("\n");
}

/** `kb read` before `kb`. */
function find([first = "", second = ""]: string[]): { name: string; words: number } | null {
  const both = `${first} ${second}`;
  if (Object.hasOwn(COMMANDS, both)) return { name: both, words: 2 };
  return Object.hasOwn(COMMANDS, first) ? { name: first, words: 1 } : null;
}

async function dispatch(cli: Cli, argv: string[]): Promise<void> {
  const [first = "--help"] = argv;
  if (first === "-h" || first === "--help") return cli.print(help());
  if (first === "-V" || first === "--version") return cli.print(`acta ${cli.version}`);
  const found = find(argv);
  const chosen = found && COMMANDS[found.name];
  if (!found || !chosen) {
    const group = Object.keys(COMMANDS).some((name) => name.startsWith(`${first} `));
    if (group && (argv.length === 1 || argv[1] === "--help" || argv[1] === "-h")) return cli.print(help(`${first} `));
    throw new Usage(`unknown command '${group ? argv.slice(0, 2).join(" ") : first}'`);
  }
  const given = argv.slice(found.words);
  if (given.includes("--help") || given.includes("-h")) return cli.print(helpOf(found.name, chosen));
  await runCommand(cli, chosen, given);
}

/** The exit code. A hook always ends well: it never stops the agent. */
export async function run(cli: Cli, argv: string[]): Promise<number> {
  try {
    await dispatch(cli, argv);
    return 0;
  } catch (error) {
    if (argv[0] === "hook") return 0;
    if (error instanceof Usage) {
      cli.warn(`acta: ${error.message}. Run 'acta --help' for the commands.`);
      return 2;
    }
    if (!(error instanceof Failed)) cli.warn(refusal(error));
    return 1;
  }
}
