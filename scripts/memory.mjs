/**
 * Measures what Acta itself holds in memory, all its processes, on the sample
 * database of the tests: `npm run memory -- [--app <executable>] [--max <MB>]`.
 * Private memory: what closing Acta would give back. Pages shared between its
 * processes, or with other programs, are counted once or not at all.
 *
 * It also fails if Chromium asked the network for anything: Acta alone does.
 * Not with `--app`: an installed Acta takes no switch that writes such a log.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import electron from "electron";
import { root } from "./build.mjs";

const SETTLE_MS = 8_000;
const { values: options } = parseArgs({ options: { app: { type: "string" }, max: { type: "string" } } });

/**
 * Every process started under `pid`, itself included. Windows keeps the id of a
 * parent that is gone and gives it to another process: only what started after
 * its parent is its child.
 */
function family(pid) {
  const all =
    process.platform === "win32"
      ? execFileSync("powershell", [
          "-NoProfile",
          "-Command",
          'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.CreationDate.Ticks)" }',
        ])
      : execFileSync("ps", ["-A", "-o", "pid=,ppid="]);
  const processes = all
    .toString()
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/).map(Number));
  const found = [pid];
  const started = new Map(processes.map(([id, , at = 0]) => [id, at]));
  for (const parent of found) {
    const children = processes.filter(([, of, at = 0]) => of === parent && at >= (started.get(parent) ?? 0));
    found.push(...children.map(([child]) => child).filter((child) => !found.includes(child)));
  }
  return found;
}

function privateMb(pids) {
  if (process.platform === "win32") {
    const list = pids.map((pid) => `IDProcess=${pid}`).join(" OR ");
    const query = `Get-CimInstance Win32_PerfRawData_PerfProc_Process -Filter "${list}" | ForEach-Object { $_.WorkingSetPrivate }`;
    const out = execFileSync("powershell", ["-NoProfile", "-Command", query]).toString();
    return (
      out
        .trim()
        .split(/\s+/)
        .reduce((sum, n) => sum + Number(n), 0) /
      1024 ** 2
    );
  }
  if (process.platform === "darwin") {
    // The "Memory" column of Activity Monitor. One process at a time: asked for
    // several, `footprint` adds a line for their total.
    const unit = { KB: 1 / 1024, MB: 1, GB: 1024 };
    const each = pids.map((pid) => {
      const out = execFileSync("footprint", ["-p", String(pid)]).toString();
      const [, name, n, u] = /^(.*?) \[\d+\].*Footprint: ([\d.]+) (KB|MB|GB)/m.exec(out) ?? [];
      if (!n) throw new Error(`footprint said: ${out.slice(0, 400)}`);
      console.log(`  ${name}: ${n} ${u}`);
      return Number(n) * unit[u];
    });
    return each.reduce((sum, n) => sum + n, 0);
  }
  return (
    pids.reduce((sum, pid) => {
      const rollup = fs.readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
      const kb = (name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(rollup)[1]);
      return sum + kb("Private_Clean") + kb("Private_Dirty");
    }, 0) / 1024
  );
}

async function measure(hardwareAcceleration) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "acta-memory-"));
  const store = { win32: ["ActaStore"], darwin: ["Library", "Application Support", "Acta", "store"] }[process.platform];
  const dir = path.join(home, ...(store ?? ["acta", "store"]));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "preferences.json"),
    JSON.stringify({ version: 1, hardwareAcceleration, layout: { v: 1, page: { groups: [{ tabs: ["topic:1"] }] } } }),
  );
  const old = { win32: ["ActaData"], darwin: ["Library", "Application Support", "Acta", "data"] }[process.platform];
  fs.cpSync(path.join(root, "tests/fixtures/acta-0.7.0"), path.join(home, ...(old ?? ["acta", "data"])), {
    recursive: true,
  });
  const netLog = path.join(home, "net.json");
  const args = [
    ...(options.app ? [] : [`--log-net-log=${netLog}`]),
    ...(process.platform === "linux" ? ["--no-sandbox"] : []),
  ];
  const app = spawn(options.app ?? electron, [...args, ...(options.app ? [] : [root])], {
    stdio: "ignore",
    env: {
      ...process.env,
      HOME: home,
      LOCALAPPDATA: home,
      XDG_DATA_HOME: home,
      XDG_STATE_HOME: home,
      ACTA_DEV_KEY_FILE: "1",
    },
  });
  try {
    await sleep(SETTLE_MS);
    if (app.exitCode !== null) throw new Error(`the app exited with code ${app.exitCode}`);
    const pids = family(app.pid);
    return { mb: Math.round(privateMb(pids)), processes: pids.length };
  } finally {
    const gone = new Promise((resolve) => app.once("exit", resolve));
    app.kill();
    await Promise.race([gone, sleep(5_000)]);
    const asked = options.app ? null : fs.readFileSync(netLog, "utf8").match(/"url":"https?:[^"]*"/g);
    if (asked) {
      console.error(`Chromium contacted the network: ${[...new Set(asked)].join(", ")}`);
      process.exitCode = 1;
    }
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// What Acta chooses by itself on an 8 GB machine: see src/main/graphics.ts.
const frugal = process.platform === "darwin" ? "on" : "off";
for (const acceleration of ["off", "on"]) {
  const { mb, processes } = await measure(acceleration);
  const label = `drawn on the ${acceleration === "off" ? "CPU" : "GPU"}${acceleration === frugal ? ", as on 8 GB machines" : ""}`;
  console.log(`${label}: ${mb} MB private, ${processes} processes`);
  if (acceleration === frugal && mb > Number(options.max ?? Infinity)) {
    console.error(`over the limit of ${options.max} MB`);
    process.exitCode = 1;
  }
}
