/**
 * Copies the packaged CLI to a stable per-user directory (ADR 0004): an update
 * ends every process that runs from the install root, and a long-lived
 * `acta mcp` must survive it. Done at install, at update and at each start; a
 * version marker makes the repeats cheap.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { baseDirsFromEnv, cliRoot, currentOs } from "../core/paths.ts";
import { errorKind, log } from "./log.ts";

const MARKER = "version.txt";
const windows = currentOs === "windows";
const EXE = windows ? "acta.exe" : "acta";

interface Layout {
  source: string;
  root: string;
  bin: string;
}

function layout(): Layout {
  const root = cliRoot(currentOs, baseDirsFromEnv());
  return { source: path.join(process.resourcesPath, "cli"), root, bin: path.join(root, "bin") };
}

function files(dir: string, prefix = ""): string[] {
  return fs
    .readdirSync(path.join(dir, prefix), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(dir, path.join(prefix, e.name)) : [path.join(prefix, e.name)]));
}

/** Copy beside, move the old file aside (it may be running), then rename. */
function replaceFile(from: string, to: string): void {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  const incoming = `${to}.new-${process.pid}`;
  fs.copyFileSync(from, incoming);
  if (windows && fs.existsSync(to)) fs.renameSync(to, `${to}.old-${process.pid}-${Date.now()}`);
  fs.renameSync(incoming, to);
}

/** Leftovers of earlier exports; one still in use stays for a later start. */
function sweep(bin: string): void {
  for (const name of files(bin).filter((n) => /\.(old|new)-[\d-]+$/.test(n))) {
    try {
      fs.rmSync(path.join(bin, name), { force: true });
    } catch {}
  }
}

export function exportCli(): void {
  const { source, bin } = layout();
  const packaged = files(source);
  const marker = path.join(bin, MARKER);
  const upToDate =
    fs.existsSync(marker) &&
    fs.readFileSync(marker, "utf8") === app.getVersion() &&
    packaged.every(
      (name) =>
        fs.statSync(path.join(bin, name), { throwIfNoEntry: false })?.size ===
        fs.statSync(path.join(source, name)).size,
    );
  if (!upToDate) {
    fs.mkdirSync(bin, { recursive: true });
    fs.rmSync(marker, { force: true });
    for (const name of packaged) replaceFile(path.join(source, name), path.join(bin, name));
    fs.writeFileSync(marker, app.getVersion());
    log("cli: exported");
  }
  sweep(bin);
  if (windows) editUserPath(bin, true);
  else link(path.join(bin, EXE));
}

/** `~/.local/bin/acta`; an `acta` there that is not ours is left alone. */
function link(target: string): void {
  const home = baseDirsFromEnv().home;
  if (!home) return;
  const at = path.join(home, ".local", "bin", "acta");
  const existing = fs.lstatSync(at, { throwIfNoEntry: false });
  if (existing) {
    if (!existing.isSymbolicLink()) return;
    const current = fs.readlinkSync(at);
    if (current === target || path.dirname(current) !== path.dirname(target)) return;
    fs.rmSync(at);
  }
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at);
}

/**
 * Adds or removes the directory in the user's PATH, keeping the value's type
 * and every other entry as they are. Setting an unused variable to nothing is
 * what tells running programs that the environment changed.
 */
function editUserPath(dir: string, present: boolean): void {
  const script = `
    $dir = $env:ACTA_CLI_DIR
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    $old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
    $same = { param($e) $e.TrimEnd('\\') -ieq $dir }
    $has = @($old -split ';' | Where-Object { & $same $_ }).Count -gt 0
    if ($has -eq $${present}) { exit }
    $kind = if ($old) { $key.GetValueKind('Path') } else { 'ExpandString' }
    $new = if ($${present}) { if ($old) { $old.TrimEnd(';') + ';' + $dir } else { $dir } }
           else { (@($old -split ';' | Where-Object { -not (& $same $_) }) -join ';') }
    $key.SetValue('Path', $new, $kind)
    [Environment]::SetEnvironmentVariable('ACTA_PATH_CHANGED', $null, 'User')`;
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...process.env, ACTA_CLI_DIR: dir },
    windowsHide: true,
    stdio: "ignore",
    timeout: 20_000,
  });
}

/** Windows uninstall: PATH, the CLIs still running, then the files. */
export function removeCli(): void {
  const { root, bin } = layout();
  if (!windows) return;
  try {
    editUserPath(bin, false);
  } catch (error) {
    log(`uninstall: PATH not cleaned (${errorKind(error)})`);
  }
  const stop = `$root = $env:ACTA_CLI_ROOT + '\\'
    Get-Process acta -ErrorAction SilentlyContinue |
      Where-Object { $_.Path -and $_.Path.StartsWith($root, 'OrdinalIgnoreCase') } | Stop-Process -Force`;
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", stop], {
    env: { ...process.env, ACTA_CLI_ROOT: root },
    windowsHide: true,
    stdio: "ignore",
    timeout: 20_000,
  });
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
