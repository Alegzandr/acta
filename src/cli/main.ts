/**
 * `acta`: the command line, the MCP server (`acta mcp`) and the hooks, on the
 * same core as the app. Packaged as a single executable (scripts/cli.mjs) and
 * exported to the user's own directory by the app (ADR 0004).
 *
 * Free text (log text, titles, queries, passphrases) comes from stdin or a
 * file, never from arguments: other processes can read those.
 */
import fs from "node:fs";
import path from "node:path";
import { isSea } from "node:sea";
import { refusal } from "../core/agent/agent.ts";
import { DB_FILE } from "../core/db.ts";
import { setNativeDir } from "../core/native.ts";
import { userStore } from "../core/open.ts";
import { linkIndexFailed } from "../core/store/folders.ts";
import { Store } from "../core/store/store.ts";
import { BACKUP_COMMANDS } from "./backup.ts";
import { type Cli, type Command, command, Failed, runCommand, Usage } from "./cli.ts";
import { FOLDER_COMMANDS } from "./folders.ts";
import { runHook } from "./hook.ts";
import { KB_COMMANDS } from "./knowledge.ts";
import { RECORD_COMMANDS } from "./records.ts";
import { serveAgent } from "./server.ts";
import { SETUP } from "./setup.ts";
import { statusLine } from "./statusline.ts";
import { TRANSCRIPT_COMMANDS } from "./transcripts.ts";

declare const __ACTA_VERSION__: string;
/** Built with `scripts/cli.mjs --dev`: the only build that takes the key file of a development run. */
declare const __ACTA_DEV__: boolean;

const COMMANDS: Record<string, Command> = {
  version: command({ about: "Print the version", run: (cli) => cli.print(`acta ${cli.version}`) }),
  setup: SETUP,
  ...FOLDER_COMMANDS,
  ...RECORD_COMMANDS,
  ...KB_COMMANDS,
  ...TRANSCRIPT_COMMANDS,
  ...BACKUP_COMMANDS,
  mcp: command({ about: "Run the MCP server on stdio (started by Claude Code)", run: serveAgent }),
  hook: command({
    about: "Run a hook of the plugin: session-start, pre-compact or pre-git (its JSON on stdin)",
    args: "<event>",
    run: runHook,
  }),
  statusline: command({ about: "Claude Code's status line (its JSON on stdin)", run: statusLine }),
};

function help(prefix = ""): string {
  const shown = Object.entries(COMMANDS).filter(([name, { hidden }]) => !hidden && name.startsWith(prefix));
  const width = Math.max(...shown.map(([name]) => name.length));
  return [
    "Acta: project tracker and scoped memory for Claude Code",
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

async function main(argv: string[]): Promise<void> {
  if (isSea()) setNativeDir(path.dirname(process.execPath));
  let opened: Store | null = null;
  const where = () => userStore({ released: !__ACTA_DEV__ });
  const cli: Cli = {
    version: __ACTA_VERSION__,
    dataDir: () => where().dir,
    store() {
      opened ??= Store.open(where());
      return opened;
    },
    existingStore: () => (fs.existsSync(path.join(where().dir, DB_FILE)) ? cli.store() : null),
    print: (text) => void process.stdout.write(`${text}\n`),
    warn: (text) => void process.stderr.write(`${text}\n`),
  };
  try {
    await dispatch(cli, argv);
    if (opened && linkIndexFailed(opened)) {
      cli.warn("warning: the hooks' pre-check file could not be updated; run `acta setup --check`");
    }
  } catch (error) {
    if (argv[0] === "hook") return;
    process.exitCode = error instanceof Usage ? 2 : 1;
    if (error instanceof Usage) cli.warn(`acta: ${error.message}. Run 'acta --help' for the commands.`);
    else if (!(error instanceof Failed)) cli.warn(refusal(error));
  } finally {
    (opened as Store | null)?.close();
  }
}

void main(process.argv.slice(2));
