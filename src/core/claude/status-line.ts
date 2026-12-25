/**
 * Acta's status line in Claude Code (ADR 0005, amendment of 2026-11-21). A
 * status line that the user had is kept by `acta setup`, and `acta statusline`
 * runs it first.
 */
import fs from "node:fs";
import path from "node:path";
import { pluginRoot } from "./plugin.ts";
import { writeAtomic } from "./settings.ts";

type Json = Record<string, unknown>;

/** What `acta setup` did, for `--remove`. Read as setups since 0.4 wrote it. */
export interface SetupRecord {
  marketplace_added?: boolean;
  plugin_installed?: boolean;
  allow_rules_added?: string[];
  /** Before the agent browser there was one rule. */
  allow_rule_added?: boolean;
  deny_rules_added?: string[];
  ask_rules_added?: string[];
  /** Whether setup made what holds them: it goes with them once empty. */
  created_settings?: boolean;
  created_permissions?: boolean;
  created_allow?: boolean;
  created_deny?: boolean;
  created_ask?: boolean;
  backup_created?: boolean;
  statusline_added?: boolean;
  /** The user's own `statusLine`, whole. */
  statusline_original?: Json | null;
  statusline_opt_out?: boolean | null;
}

const recordFile = (dataDir: string) => path.join(pluginRoot(dataDir), "setup-record.json");

export function readRecord(dataDir: string): SetupRecord {
  try {
    return JSON.parse(fs.readFileSync(recordFile(dataDir), "utf8")) as SetupRecord;
  } catch {
    return {};
  }
}

export function saveRecord(dataDir: string, record: SetupRecord): void {
  fs.mkdirSync(pluginRoot(dataDir), { recursive: true });
  // It holds the user's own status line: never half written.
  writeAtomic(recordFile(dataDir), `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * Without quotes, so that Git Bash, PowerShell and `sh` all run it. A path that
 * one of them would split falls back to `acta` on the `PATH` (ADR 0004).
 */
export function statusLineCommand(exe: string): string {
  const plain = exe.replaceAll("\\", "/");
  return `${/^[\w/:.-]+$/.test(plain) ? plain : "acta"} statusline`;
}

/** An `acta` anywhere, run with `statusline`. */
export function isActaStatusLine(command: string): boolean {
  const [, quoted, plain, rest = ""] = /^\s*(?:"([^"]*)"|(\S+))(.*)$/s.exec(command) ?? [];
  const name = (quoted ?? plain ?? "").split(/[\\/]/).at(-1);
  return /^acta(-cli)?(\.exe)?$/i.test(name ?? "") && rest.trim().split(/\s+/).includes("statusline");
}

/** The user's own command. Never one of Acta's: it would call itself. */
export function originalStatusLine(dataDir: string): string | null {
  const command = readRecord(dataDir).statusline_original?.command;
  return typeof command === "string" && command.trim() && !isActaStatusLine(command) ? command : null;
}
