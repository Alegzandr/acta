/** Which model suits a computer (ADR 0014, 4). Sizes are decimal: a machine of 8 GB reports a little less than 8 GiB. */
import type { Recommendation } from "../../shared/voice.ts";

const GB = 1_000_000_000;

/** `metal`: memory shared with the processor. Otherwise a card with memory of its own, in bytes. */
export type Gpu = "metal" | { memory: number } | null;

export interface Machine {
  memory: number;
  physicalCores: number;
  gpu: Gpu;
}

export function recommend({ memory, physicalCores, gpu }: Machine): Recommendation {
  const turbo = gpu === "metal" ? memory >= 8 * GB : gpu !== null && gpu.memory >= 4 * GB && memory >= 4 * GB;
  if (turbo) return { model: "large-turbo", by: "gpu" };
  if (memory >= 8 * GB && physicalCores >= 4) return { model: "small", by: "cpu" };
  if (memory >= 4 * GB) return { model: "base", by: "cpu" };
  if (memory >= 2 * GB) return { model: "tiny", by: "cpu" };
  return { model: null };
}

/** One core stays with the rest of the computer; past eight, decoding gains nothing. */
export const decodeThreads = (physicalCores: number) => Math.min(8, Math.max(1, physicalCores - 1));
