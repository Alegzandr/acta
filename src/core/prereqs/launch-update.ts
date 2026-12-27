/** Claude Code's update when Acta starts (ADR 0013, amendment 2026-12-27): whether the user wants it, and how it ended. */
import { isOn, readSettings } from "../claude/settings-read.ts";
import type { Plan } from "./commands.ts";
import type { Machine } from "./detect.ts";

/** `claude update` runs whatever the first says: Acta, which runs it unasked, follows both. */
const SWITCHES = ["DISABLE_AUTOUPDATER", "DISABLE_UPDATES"];

/** The user, or their company, told Claude Code not to update by itself: in the environment or in its settings. */
export async function updatesTurnedOff({ os, env }: Pick<Machine, "os" | "env">, managed?: string): Promise<boolean> {
  const settings = await readSettings(env, { os, ...(managed !== undefined && { managed }) });
  return SWITCHES.some((name) => isOn(settings.env[name]));
}

/** winget ends with an error when there is nothing newer: APPINSTALLER_CLI_ERROR_UPDATE_NOT_APPLICABLE. */
export const nothingNewer = ({ source }: Plan, code: number | null) =>
  source === "winget" && code !== null && code >>> 0 === 0x8a15002b;
