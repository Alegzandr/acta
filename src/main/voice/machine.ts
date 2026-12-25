/** How many cores the processor really has, which Node does not say. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { loadNative } from "../../core/native.ts";

export function physicalCores(): number {
  try {
    const count = { win32: windows, darwin: mac, linux }[process.platform as "linux"]();
    if (count > 0) return count;
  } catch {
    // The guess below.
  }
  return Math.ceil(os.cpus().length / 2);
}

function linux(): number {
  const dir = "/sys/devices/system/cpu";
  const siblings = fs
    .readdirSync(dir)
    .filter((name) => /^cpu\d+$/.test(name))
    .flatMap((name) => {
      const file = `${dir}/${name}/topology/thread_siblings_list`;
      return fs.existsSync(file) ? [fs.readFileSync(file, "utf8")] : [];
    });
  return new Set(siblings).size;
}

const mac = () => Number(execFileSync("/usr/sbin/sysctl", ["-n", "hw.physicalcpu"], { encoding: "utf8" }));

/** One record for each core, each saying its own size. */
function windows(): number {
  const koffi = loadNative<typeof import("koffi")>("koffi");
  const ask = koffi
    .load("kernel32.dll")
    .func("bool GetLogicalProcessorInformationEx(int relation, void *records, _Inout_ uint32 *length)");
  const CORES = 0;
  const length = [0];
  ask(CORES, null, length);
  const records = Buffer.alloc(length[0] ?? 0);
  if (!ask(CORES, records, length)) return 0;
  let count = 0;
  for (let at = 0; at + 8 <= records.length; count++) at += records.readUInt32LE(at + 4) || records.length;
  return count;
}
