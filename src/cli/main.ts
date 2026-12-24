/**
 * `acta`: the command line, the MCP server (`acta mcp`) and the hooks, on the
 * same core as the app. Packaged as a single executable (scripts/cli.mjs) and
 * exported to the user's own directory by the app (ADR 0004).
 *
 * Free text (log text, titles, queries, passphrases) comes from stdin or a
 * file, never from arguments: other processes can read those.
 */
import path from "node:path";
import { isSea } from "node:sea";
import { toWire } from "../core/error.ts";
import { setNativeDir } from "../core/native.ts";
import { userStore } from "../core/open.ts";
import { Store } from "../core/store/store.ts";
import { type Cli, Usage } from "./cli.ts";
import { serveMcp } from "./mcp.ts";
import { snapshot } from "./snapshot.ts";

declare const __ACTA_VERSION__: string;

interface Command {
  about: string;
  run(cli: Cli): void | Promise<void>;
}

const COMMANDS: Record<string, Command> = {
  version: { about: "Print the version", run: (cli) => cli.print(`acta ${cli.version}`) },
  mcp: { about: "Run the MCP server on stdio (started by Claude Code)", run: serveMcp },
  snapshot: { about: "List or restore automatic snapshots", run: snapshot },
};

function help(): string {
  const width = Math.max(...Object.keys(COMMANDS).map((name) => name.length));
  const lines = Object.entries(COMMANDS).map(([name, { about }]) => `  ${name.padEnd(width)}  ${about}`);
  return [
    "Acta: project tracker and scoped memory for Claude Code",
    "",
    "Usage: acta [COMMAND]",
    "",
    "Commands:",
    ...lines,
    "",
    "Options:",
    "  -h, --help     Print help",
    "  -V, --version  Print version",
  ].join("\n");
}

async function main(argv: string[]): Promise<void> {
  if (isSea()) setNativeDir(path.dirname(process.execPath));
  let opened: Store | null = null;
  const [name = "--help", ...args] = argv;
  const cli: Cli = {
    version: __ACTA_VERSION__,
    args,
    store() {
      opened ??= Store.open(userStore({ released: isSea() }));
      return opened;
    },
    print: (text) => void process.stdout.write(`${text}\n`),
  };
  try {
    if (name === "-h" || name === "--help") return cli.print(help());
    const command = Object.hasOwn(COMMANDS, name)
      ? COMMANDS[name]
      : name === "-V" || name === "--version"
        ? COMMANDS.version
        : null;
    if (!command) throw new Usage(`unknown command '${name}'. See acta --help.`);
    await command.run(cli);
  } finally {
    (opened as Store | null)?.close();
  }
}

main(process.argv.slice(2)).catch((error) => {
  const usage = error instanceof Usage;
  process.stderr.write(`error: ${usage ? error.message : toWire(error).message}\n`);
  process.exitCode = usage ? 2 : 1;
});
