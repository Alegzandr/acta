import { expect, test } from "vitest";
import { decodeThreads, type Gpu, recommend } from "../../src/core/voice/hardware.ts";

const GB = 1e9;
const pick = (memory: number, physicalCores: number, gpu: Gpu = null) => recommend({ memory, physicalCores, gpu });

test("the model that suits a computer", () => {
  expect(pick(16 * GB, 8, "metal")).toEqual({ model: "large-turbo", by: "gpu" });
  expect(pick(8 * GB, 4)).toEqual({ model: "small", by: "cpu" });
  expect(pick(4 * GB, 2)).toEqual({ model: "base", by: "cpu" });
  expect(pick(2 * GB, 2)).toEqual({ model: "tiny", by: "cpu" });
  expect(pick(1.9 * GB, 4)).toEqual({ model: null });
});

test("the edges", () => {
  expect(pick(7.9 * GB, 8).model).toBe("base");
  expect(pick(7.9 * GB, 8, "metal").model).toBe("base");
  expect(pick(16 * GB, 3).model).toBe("base");
  expect(pick(3.9 * GB, 8).model).toBe("tiny");
  // 8 GiB less what the firmware took.
  expect(pick(7.8 * 2 ** 30, 4).model).toBe("small");
});

test("a graphics card needs 4 GB of its own", () => {
  expect(pick(8 * GB, 2, { memory: 4 * 2 ** 30 })).toEqual({ model: "large-turbo", by: "gpu" });
  expect(pick(16 * GB, 8, { memory: 3.9 * GB })).toEqual({ model: "small", by: "cpu" });
  expect(pick(3.9 * GB, 4, { memory: 8 * GB }).model).toBe("tiny");
});

test("one core is left alone, and eight are enough", () => {
  expect([0, 1, 2, 4, 9, 32].map(decodeThreads)).toEqual([1, 1, 1, 3, 8, 8]);
});
