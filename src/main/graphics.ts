import fs from "node:fs";
import type { Os } from "../core/paths.ts";

/** 8 GB machines report a little less than 8 GiB, or a little more. */
export const isSmall = (memoryBytes: number): boolean => memoryBytes < 9 * 1024 ** 3;

/** What a graphics driver puts in `/dev`: Linux's own, NVIDIA's, and the one of Windows under WSL. */
const DEVICES = /^(renderD\d+|nvidiactl|dxg)$/;

/** False on a Linux with no graphics card, as a virtual machine or a remote desktop. */
function hasCard(dev: string): boolean {
  const names = (dir: string): string[] => {
    try {
      return fs.readdirSync(dir);
    } catch {
      return [];
    }
  };
  return [...names(dev), ...names(`${dev}/dri`)].some((name) => DEVICES.test(name));
}

/**
 * Whether Chromium should draw without the graphics card, when the person left
 * the choice to Acta. It saves the memory of the GPU process, about 75 MB. On
 * macOS it costs more instead. With no card, the system's libraries would
 * imitate one on the CPU, for the same memory and more work.
 */
export function drawsOnCpu(os: Os, memoryBytes: number, dev = "/dev"): boolean {
  if (os === "macos") return false;
  return isSmall(memoryBytes) || (os === "linux" && !hasCard(dev));
}
