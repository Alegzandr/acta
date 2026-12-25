/**
 * `acta`: the command line, the MCP server (`acta mcp`) and the hooks, on the
 * same core as the app. Packaged as a single executable (scripts/cli.mjs) and
 * exported to the user's own directory by the app (ADR 0004).
 *
 * Free text (log text, titles, queries, passphrases) comes from stdin or a
 * file, never from arguments: other processes can read those.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isSea } from "node:sea";
import { DB_FILE } from "../core/db.ts";
import { readMarker } from "../core/keys.ts";
import { setNativeDir } from "../core/native.ts";
import { userStore } from "../core/open.ts";
import { linkIndexFailed } from "../core/store/folders.ts";
import { Store } from "../core/store/store.ts";
import type { Cli } from "./cli.ts";
import { run } from "./commands.ts";

declare const __ACTA_VERSION__: string;
/** Built with `scripts/cli.mjs --dev`: the only build that takes the key file of a development run. */
declare const __ACTA_DEV__: boolean;

/** Less than a hook has (10 s), what comes before and after counted. */
const APART_MS = 6_000;
/** Nothing in this process runs while a keyring is asked: only another one can be stopped. */
function apart(args: string[], input: string): string | null {
  const script = isSea() ? [] : process.argv.slice(1, 2);
  const { status, stdout } = spawnSync(process.execPath, [...script, ...args], {
    ...{ input, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"], timeout: APART_MS, killSignal: "SIGKILL" },
  });
  return status === 0 ? stdout : null;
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
    // A key file asks nobody.
    mayWait: () => opened === null && process.platform === "linux" && readMarker(where().dir) !== "file",
    apart,
    existingStore: () => (fs.existsSync(path.join(where().dir, DB_FILE)) ? cli.store() : null),
    print: (text) => void process.stdout.write(`${text}\n`),
    warn: (text) => void process.stderr.write(`${text}\n`),
  };
  process.exitCode = await run(cli, argv);
  const store = opened as Store | null;
  if (store && linkIndexFailed(store)) {
    cli.warn("warning: the hooks' pre-check file could not be updated; run `acta setup --check`");
  }
  store?.close();
}

void main(process.argv.slice(2));
