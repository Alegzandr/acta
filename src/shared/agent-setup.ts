/** Acta's setup in the agents, as Settings and the status bar show it (layout.md 4.6). */

import type { Provider } from "./providers.ts";

export interface SetupCheck {
  /** The plugin's files are written, and the `acta` command is there. */
  files: boolean;
  /** The marketplace is added and the plugin installed. */
  plugin: boolean;
  /** Claude Code's settings hold Acta's rules. The others have none: as `plugin`. */
  rule: boolean;
}

export interface SetupState {
  /** Null before the first answer, and when nothing could be checked. */
  check: SetupCheck | null;
  /** The first check has answered: until then nothing is claimed. */
  checked: boolean;
  /** A check, setup or removal is running. */
  busy: boolean;
  /** The `acta` command, to run setup by hand. */
  cli: string | null;
}

export const NOT_CHECKED: SetupState = { check: null, checked: false, busy: false, cli: null };
/** Of those that are on. */
export type SetupStates = Partial<Record<Provider, SetupState>>;

export const isSetUp = ({ files, plugin, rule }: SetupCheck): boolean => files && plugin && rule;

/** A number: how many of the three steps are done. */
export type SetupStatus = "pending" | "unknown" | "ready" | number;
export function setupStatus({ checked, check }: Pick<SetupState, "checked" | "check">): SetupStatus {
  if (!checked) return "pending";
  if (!check) return "unknown";
  return isSetUp(check) ? "ready" : [check.files, check.plugin, check.rule].filter(Boolean).length;
}

export type ClaudeStatus = "not_set_up" | "no_folder" | "ready";
/** `hasFolder`: null without an open project, where setup alone decides. */
export function claudeStatus(check: SetupCheck | null, hasFolder: boolean | null): ClaudeStatus {
  if (!check || !isSetUp(check)) return "not_set_up";
  return hasFolder === false ? "no_folder" : "ready";
}
