/**
 * The hosts that go around the computer's own proxy. Chromium follows them by
 * itself and does not say them, and the programs of a terminal need them.
 */
import path from "node:path";
import { currentOs, type Os } from "../paths.ts";
import { runWithin } from "../process.ts";
import { splitList } from "./proxy.ts";

const LIMIT_MS = 2_000;
const INTERNET_SETTINGS = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";

const SOURCES: Record<Os, { program: string; args: string[]; read(text: string): string[] }> = {
  windows: {
    program: path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe"),
    args: ["query", INTERNET_SETTINGS],
    read: windowsBypass,
  },
  macos: { program: "/usr/sbin/scutil", args: ["--proxy"], read: macosBypass },
  linux: { program: "gsettings", args: ["list-recursively", "org.gnome.system.proxy"], read: gnomeBypass },
};

/** Empty without a proxy set by hand, or when the system does not say. */
export async function systemBypass(): Promise<string[]> {
  const { program, args, read } = SOURCES[currentOs];
  const ran = await runWithin({ program, args }, { limit: LIMIT_MS }).catch(() => null);
  return ran?.code === 0 ? read(ran.stdout) : [];
}

export function windowsBypass(text: string): string[] {
  const value = (name: string) => new RegExp(`^\\s+${name}\\s+REG_\\w+\\s+(.*?)\\s*$`, "m").exec(text)?.[1];
  return Number(value("ProxyEnable") ?? 0) === 0 ? [] : splitList(value("ProxyOverride") ?? "");
}

export function macosBypass(text: string): string[] {
  if (!/^\s*(?:HTTPS|SOCKS)Enable : 1\s*$/m.test(text)) return [];
  const [, list = ""] = /ExceptionsList : <array> \{([^}]*)\}/.exec(text) ?? [];
  return [...list.matchAll(/^\s*\d+ : (.+?)\s*$/gm)].flatMap(([, host]) => host ?? []);
}

export function gnomeBypass(text: string): string[] {
  const value = (name: string) => new RegExp(`^org\\.gnome\\.system\\.proxy ${name} (.*)$`, "m").exec(text)?.[1] ?? "";
  if (!value("mode").includes("manual")) return [];
  return [...value("ignore-hosts").matchAll(/'([^']*)'/g)].flatMap(([, host]) => host || []);
}
