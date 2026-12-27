/** What Claude Code's settings say to a session, read and never written: its model and its environment. */
import fs from "node:fs/promises";
import { managedDir, settingsSources } from "../agent/fill/deny.ts";
import type { Os } from "../paths.ts";
import { withoutBom } from "../text.ts";
import { claudeConfigDir } from "./launch.ts";

export interface ReadSettings {
  model: string | null;
  /** The process's, then what each file adds to it. */
  env: Record<string, unknown>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The user's, the folder's, then the company's, which wins. A file that cannot be read says nothing. */
export async function readSettings(
  env: NodeJS.ProcessEnv,
  { cwd, os, managed = managedDir(os) }: { cwd?: string; os?: Os; managed?: string | null } = {},
): Promise<ReadSettings> {
  const read: ReadSettings = { model: null, env: { ...env } };
  const places = { configDir: claudeConfigDir(env), managedDir: managed, dirs: cwd ? [cwd] : [] };
  for (const { file } of settingsSources(places)) {
    try {
      const settings: unknown = JSON.parse(withoutBom(await fs.readFile(file, "utf8")));
      if (!isObject(settings)) continue;
      if (typeof settings.model === "string" && settings.model) read.model = settings.model;
      if (isObject(settings.env)) Object.assign(read.env, settings.env);
    } catch {
      // Absent, most often. Claude Code itself says when one is damaged.
    }
  }
  return read;
}

/** As Claude Code reads a switch of its environment. */
export const isOn = (value: unknown) =>
  !["", "0", "false", "no", "off", "undefined", "null"].includes(String(value).toLowerCase());
