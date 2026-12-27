/**
 * Install and update, for real, on a disposable machine: it installs Acta for the
 * current user, opens windows and leaves things behind. Never on a machine in use.
 *
 *   node scripts/ci/update.mjs rust      0.7.0 is installed, makes its data, then takes
 *                                        this build's package as its updater would
 *   node scripts/ci/update.mjs electron  this build is installed, finds a newer one on a
 *                                        local feed, and becomes it, with no question
 *
 *   node scripts/ci/update.mjs latest    the latest release is installed, is given data,
 *                                        and becomes this build, before it is published
 *
 *   node scripts/ci/update.mjs published <from> <to>
 *                                        the same from GitHub's releases, once published
 *
 * They expect `releases/<channel>` (this version) and `electron` also `next/<channel>`
 * (a higher one), but for `published`, which takes both from GitHub.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { root } from "../build.mjs";
import { currentChannel } from "../native.mjs";

const RUST = "0.7.0";
const REPO = "https://github.com/Alegzandr/acta";
const UPDATE_TIMEOUT_MS = 180_000;

const scenario = process.argv[2];
const channel = currentChannel();
const windows = process.platform === "win32";
const mac = process.platform === "darwin";
const home = os.homedir();
const local = process.env.LOCALAPPDATA ?? "";
const share = path.join(home, ".local/share");
const at = windows
  ? {
      app: path.join(local, "Acta/current/Acta.exe"),
      log: path.join(local, "ActaStore/logs/acta.log"),
      oldData: path.join(local, "ActaData"),
      data: path.join(local, "ActaStore"),
      cli: path.join(local, "ActaCli/bin/acta.exe"),
      update: path.join(local, "Acta/Update.exe"),
    }
  : mac
    ? {
        app: path.join(home, "Applications/Acta.app"),
        log: path.join(home, "Library/Logs/Acta/acta.log"),
        oldData: path.join(home, "Library/Application Support/Acta/data"),
        data: path.join(home, "Library/Application Support/Acta/store"),
        cli: path.join(home, "Library/Application Support/ActaCli/bin/acta"),
        update: path.join(home, "Applications/Acta.app/Contents/MacOS/UpdateMac"),
      }
    : {
        app: path.join(share, "acta/Acta.AppImage"),
        log: path.join(home, ".local/state/acta/acta.log"),
        oldData: path.join(share, "acta/data"),
        data: path.join(share, "acta/store"),
        cli: path.join(share, "acta-cli/bin/acta"),
        update: null,
      };

const versionOf = (dir) =>
  JSON.parse(fs.readFileSync(path.join(root, dir, channel, `releases.${channel}.json`), "utf8")).Assets.find(
    ({ Type }) => Type === "Full",
  );
const wholeLog = () => (fs.existsSync(at.log) ? fs.readFileSync(at.log, "utf8") : "");
/** Several scenarios run on one machine: what an earlier step logged proves nothing. */
let seen = wholeLog().length;
const logged = () => wholeLog().slice(seen);
const ok = (what) => console.log(`ok: ${what}`);
function check(condition, what) {
  if (condition) return ok(what);
  console.error(`failed: ${what}\n--- log ---\n${logged()}`);
  stop();
  process.exit(1);
}
async function until(condition, what, ms) {
  const deadline = Date.now() + ms;
  while (!condition() && Date.now() < deadline) await sleep(500);
  check(condition(), what);
}

const quiet = (command, args, options = {}) => {
  try {
    return execFileSync(command, args, { encoding: "utf8", ...options });
  } catch {
    return "";
  }
};

/** Every process started from the installed app. */
function running() {
  if (windows) {
    const script = `Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith('${path.join(local, "Acta")}\\') } | ForEach-Object Id`;
    return quiet("powershell", ["-NoProfile", "-Command", script]).split(/\s+/).filter(Boolean);
  }
  const pattern = mac ? `${at.app}/Contents/` : "\\.mount_Acta|Acta\\.AppImage";
  return quiet("pgrep", ["-f", pattern]).split(/\s+/).filter(Boolean);
}
/** On macOS the app alone, as install.sh does: signalled together with its helpers, it may wait for them. */
function stop() {
  const pids = mac ? quiet("pgrep", ["-f", `^${at.app}/Contents/MacOS/Acta( |$)`]).split(/\s+/).filter(Boolean) : running();
  for (const pid of pids) {
    try {
      process.kill(Number(pid), windows ? "SIGKILL" : "SIGTERM");
    } catch {}
  }
}
async function stopped() {
  stop();
  const deadline = Date.now() + 20_000;
  while (running().length > 0 && Date.now() < deadline) await sleep(500);
  if (running().length > 0 && !windows) console.error(quiet("ps", ["-p", running().join(","), "-o", "pid,stat,command"]));
  check(running().length === 0, "Acta closed");
}

function launch(env = {}) {
  const [command, args] = mac
    ? ["open", [...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), at.app]]
    : [at.app, []];
  spawn(command, args, { env: { ...process.env, ...env }, detached: true, stdio: "ignore" }).unref();
}

async function download(version, name, to) {
  const response = await fetch(`${REPO}/releases/download/v${version}/${name}`);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  fs.writeFileSync(to, Buffer.from(await response.arrayBuffer()));
}

/** What install.sh and install.ps1 do with the file they downloaded. */
function install(file) {
  if (windows) execFileSync(file, ["--silent"]);
  else if (mac) {
    fs.mkdirSync(path.dirname(at.app), { recursive: true });
    fs.rmSync(at.app, { recursive: true, force: true });
    execFileSync("ditto", ["-x", "-k", file, path.dirname(at.app)]);
  } else {
    fs.mkdirSync(path.dirname(at.app), { recursive: true });
    fs.copyFileSync(file, at.app);
    fs.chmodSync(at.app, 0o755);
  }
}
const installer = windows ? `Acta-${channel}-Setup.exe` : mac ? `Acta-${channel}-Portable.zip` : `Acta-${channel}.AppImage`;

function fingerprint(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => /^acta\.db$|key/.test(name))
    .map((name) => `${name} ${fs.statSync(path.join(dir, name)).size}`)
    .join(", ");
}

async function verify(version) {
  await until(() => logged().includes(`[${version} pid`), `Acta ${version} runs`, 60_000);
  // Exported behind the window: until then the one of the earlier version answers.
  const says = () => quiet(at.cli, ["--version"]).trim() === `acta ${version}`;
  await until(says, `the command line says acta ${version}`, 60_000);
  if (mac) {
    execFileSync("codesign", ["--verify", "--deep", at.app], { stdio: "inherit" });
    ok("the bundle's ad hoc signature is valid");
  }
  check(running().length > 0, "it stays open");
}

/** Starts the installed app until it has replaced itself. */
async function updatesItselfTo(version, env = {}) {
  const started = Date.now();
  const becameNext = () => logged().includes(`[${version} pid`);
  await stopped();
  seen = wholeLog().length;
  launch(env);
  // Too slow for the launch's budget: the window opens, and the next start applies it.
  await until(() => becameNext() || /: budget spent/.test(logged()), "the update was found", UPDATE_TIMEOUT_MS);
  if (!becameNext()) {
    const complete = path.join(at.data, "update", `releases.${channel}.json`);
    await until(() => fs.existsSync(complete), "the package was downloaded behind the window", UPDATE_TIMEOUT_MS);
    await stopped();
    launch(env);
  }
  await until(becameNext, `it became ${version}`, UPDATE_TIMEOUT_MS);
  await verify(version);
  console.log(`updated in ${Math.round((Date.now() - started) / 1000)} s`);
}

/** The packages of `dir` as GitHub serves them; an empty one offers no update. */
async function feed(dir) {
  const server = http.createServer((request, response) => {
    const file = path.join(root, dir, channel, path.basename(request.url));
    if (!fs.existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, { "content-length": fs.statSync(file).size });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    env: { ACTA_UPDATE_FEED: `http://127.0.0.1:${server.address().port}/` },
    close: () => server.close(),
  };
}

const TITLE = "Alexandre's topic, written before the update";

/** Starts the installed version, which has no update to take, and writes in it. Returns what to check afterwards. */
async function withData(version) {
  // The scenario before this one left its own, perhaps of a version that this one cannot read.
  if (!process.env.CI) throw new Error("this deletes Acta's data: for a CI runner only");
  fs.rmSync(at.data, { recursive: true, force: true });
  // On Windows the log was in there.
  seen = wholeLog().length;
  const nothing = await feed("no-update");
  launch(nothing.env);
  await verify(version);
  const opened = new RegExp(`\\[${version} pid \\d+\\] database: (created|imported)`);
  await until(() => opened.test(logged()), `Acta ${version} made its database`, 60_000);
  await stopped();
  nothing.close();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "acta-data-"));
  const acta = (args, input) => execFileSync(at.cli, args, { cwd, input, encoding: "utf8" });
  acta(["link", cwd]);
  acta(["create", "topic"], TITLE);
  check(acta(["brief", "T-1"]).includes(TITLE), `Acta ${version} has a topic`);
  return async (updated) => {
    const opened = new RegExp(`\\[${updated} pid \\d+\\] database: existing`);
    await until(() => opened.test(logged()), `Acta ${updated} opened the same data`, 60_000);
    check(quiet(at.cli, ["brief", "T-1"], { cwd }).includes(TITLE), "the topic is still there");
  };
}

const downloaded = path.join(os.tmpdir(), installer);

if (scenario === "rust") {
  const current = versionOf("releases");
  await download(RUST, installer, downloaded);
  install(downloaded);
  // A start without its update check, which exports its command line, which makes
  // the database and the key as the app would.
  if (mac) execFileSync("open", [at.app, "--args", "--specimen"]);
  else spawn(at.app, ["--specimen"], { detached: true, stdio: "ignore" }).unref();
  await until(() => fs.existsSync(path.join(path.dirname(at.cli), "version.txt")), `Acta ${RUST} runs`, 60_000);
  execFileSync(at.cli, ["snapshot", "list"], { stdio: "inherit" });
  await stopped();
  const before = fingerprint(at.oldData);
  const packed = path.join(root, "releases", channel, current.FileName);
  if (at.update) {
    execFileSync(at.update, ["apply", "--silent", "--package", packed, ...(windows ? [] : ["--root", at.app])], {
      stdio: "inherit",
    });
  } else {
    // UpdateNix sits in the AppImage; it replaces the file APPIMAGE names.
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "acta-"));
    execFileSync(at.app, ["--appimage-extract"], { cwd: work, stdio: "ignore" });
    const updater = path.join(work, "squashfs-root/usr/bin/UpdateNix");
    execFileSync(updater, ["apply", "--silent", "--package", packed, "--root", at.app], { stdio: "inherit" });
  }
  if (running().length === 0) launch();
  await verify(current.Version);
  // Behind the window, which a slow machine shows well before.
  await until(() => /database: imported/.test(logged()), "the data of the Rust app was imported", 60_000);
  check(fingerprint(at.oldData) === before, "the old database and key are as they were");
} else if (scenario === "electron") {
  install(path.join(root, "releases", channel, installer));
  const next = await feed("next");
  await updatesItselfTo(versionOf("next").Version, next.env);
  next.close();
} else if (scenario === "latest") {
  const current = versionOf("releases").Version;
  const response = await fetch(`${REPO}/releases/latest/download/releases.${channel}.json`);
  if (!response.ok) throw new Error(`the latest release's feed: HTTP ${response.status}`);
  const latest = (await response.json()).Assets.find(({ Type }) => Type === "Full").Version;
  if (latest === current) {
    console.log(`skipped: ${current} is already published, nothing older than this build is the latest`);
    process.exit(0);
  }
  await download(latest, installer, downloaded);
  install(downloaded);
  const kept = await withData(latest);
  const built = await feed("releases");
  await updatesItselfTo(current, built.env);
  built.close();
  await kept(current);
} else if (scenario === "published") {
  const [from, to] = process.argv.slice(3);
  await download(from, installer, downloaded);
  install(downloaded);
  const kept = await withData(from);
  await updatesItselfTo(to);
  await kept(to);
} else {
  throw new Error("rust, electron, latest or published <from> <to>");
}
await stopped();
if (windows && scenario !== "rust") {
  execFileSync(at.update, ["--uninstall", "--silent"], { stdio: "inherit" });
  await until(() => !fs.existsSync(at.app) && !fs.existsSync(at.cli), "uninstalled, command line included", 60_000);
  check(fs.existsSync(path.join(at.data, "acta.db")), "the data stayed");
}
process.exit(0);
