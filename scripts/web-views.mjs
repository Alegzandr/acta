/** Runs `tests/electron/web-views.ts` in Electron: the web views, and the process that opens bundles. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import electron from "electron";
import * as esbuild from "esbuild";
import { nodeOptions } from "./build.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acta-web-"));
try {
  const main = path.join(dir, "main.cjs");
  await esbuild.build({ ...nodeOptions(true), entryPoints: ["tests/electron/web-views.ts"], outfile: main });
  const bundle = path.join(dir, "bundle.cjs");
  await esbuild.build({ ...nodeOptions(true), entryPoints: ["src/main/vault/bundle-reader.ts"], outfile: bundle });
  const args = [...(process.platform === "linux" ? ["--no-sandbox"] : []), main, dir];
  const { status } = spawnSync(electron, args, { stdio: "inherit", timeout: 60_000, killSignal: "SIGKILL" });
  process.exitCode = status ?? 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
