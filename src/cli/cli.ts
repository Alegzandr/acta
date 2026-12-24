/** What every command of `acta` receives. */
import type { Store } from "../core/store/store.ts";

export interface Cli {
  version: string;
  /** What follows the command's name. */
  args: string[];
  /** Opened on first use: help, `tools/list` and refusals need no database. */
  store(): Store;
  print(text: string): void;
}

/** Wrong usage: its message and exit code 2. Anything else that fails exits with 1. */
export class Usage extends Error {}
