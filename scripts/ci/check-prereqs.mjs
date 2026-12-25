/**
 * What Acta installs with, against what the world serves today (ADR 0013).
 * Read only: nothing is installed.
 *  1. Each winget id still resolves, with the flags Acta passes.
 *  2. Claude Code's setup page still shows the two installers Acta runs.
 * Windows only, for winget.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import {
  CLAUDE_INSTALL_PS1,
  CLAUDE_INSTALL_SH,
  PAGES,
  WINGET_FLAGS,
  WINGET_IDS,
} from "../../src/core/prereqs/commands.ts";

const rows = [];
let failed = false;
const say = (check, result, error) => {
  // A pipe inside a table's cell.
  rows.push(`| ${check.replaceAll("|", "\\|")} | ${error ?? result} |`);
  if (!error) return;
  failed = true;
  console.log(`::error::${check}: ${error}. See ADR 0013 and src/core/prereqs/commands.ts`);
};

const winget = (...args) => spawnSync("winget", args, { encoding: "utf8" });
if (winget("--version").error) {
  // It ships with Windows Server 2025, but is registered for a user at their first sign-in.
  process.env.PATH = `${process.env.LOCALAPPDATA}\\Microsoft\\WindowsApps;${process.env.PATH}`;
  const register = "Add-AppxPackage -RegisterByFamilyName -MainPackage Microsoft.DesktopAppInstaller_8wekyb3d8bbwe";
  try {
    execFileSync("powershell", ["-NoProfile", "-Command", register], { stdio: "inherit" });
  } catch (error) {
    console.log(`winget was not registered: ${error.message}`);
  }
}
if (winget("--version").error) say("winget", "", "not on this runner, so its ids were not checked");
else {
  // `show` installs nothing, so it has no package terms to accept.
  const flags = WINGET_FLAGS.filter((flag) => flag !== "--accept-package-agreements");
  for (const id of Object.values(WINGET_IDS)) {
    const { status, stdout, stderr } = winget("show", "--id", id, ...flags);
    const version = /^\s*Version:\s*(\S+)/m.exec(stdout)?.[1];
    if (status !== 0) console.log(stdout, stderr);
    say(`winget \`${id}\``, `ok, version ${version}`, status === 0 ? null : `ended with code ${status}`);
  }
}

const page = PAGES.claude.windows;
let text = "";
try {
  const answer = await fetch(page);
  if (!answer.ok) throw new Error(`status ${answer.status}`);
  // Code is coloured word by word: compared without the tags.
  text = (await answer.text())
    .replace(/<[^>]*>/g, "")
    .replace(/&#x27;|&#39;/g, "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
} catch (error) {
  say(page, "", `could not be read (${error.message})`);
}
for (const command of text ? [CLAUDE_INSTALL_SH, CLAUDE_INSTALL_PS1] : []) {
  say(`\`${command}\` on ${page}`, "ok", text.includes(command) ? null : "no longer shown");
}

const table = ["### Claude Code prerequisites (ADR 0013)", "", "| Check | Result |", "|---|---|", ...rows, ""].join("\n");
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, table);
if (failed) process.exitCode = 1;
