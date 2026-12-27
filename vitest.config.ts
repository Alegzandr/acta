import { defineConfig } from "vitest/config";

/** Only stops a test that hangs. A CI runner's disk can stall for half a minute, cleanups included. */
const limit = process.env.CI ? 90_000 : 20_000;

export default defineConfig({
  test: { include: ["tests/**/*.test.{ts,tsx}"], testTimeout: limit, hookTimeout: limit },
});
