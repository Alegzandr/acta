/** Runs `tests/electron/web-views.ts` in Electron: the web views, the process that opens bundles, and `page.tsx` in a page. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import electron from "electron";
import * as esbuild from "esbuild";
import { nodeOptions } from "./build.mjs";

const root = path.resolve(import.meta.dirname, "..");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acta-web-"));
try {
  const main = path.join(dir, "main.cjs");
  await esbuild.build({ ...nodeOptions(true), entryPoints: ["tests/electron/web-views.ts"], outfile: main });
  const bundle = path.join(dir, "bundle.cjs");
  await esbuild.build({ ...nodeOptions(true), entryPoints: ["src/main/vault/bundle-reader.ts"], outfile: bundle });
  await esbuild.build({
    ...{ absWorkingDir: root, bundle: true, jsx: "automatic", logLevel: "warning", outdir: dir },
    entryPoints: ["tests/electron/page.tsx"],
    define: { "process.env.NODE_ENV": '"production"' },
    loader: { ".ttf": "empty", ".woff2": "empty" },
  });
  fs.writeFileSync(
    path.join(dir, "page.html"),
    '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="page.css"><script defer src="page.js"></script>',
  );
  const args = [...(process.platform === "linux" ? ["--no-sandbox"] : []), "--remote-debugging-port=0", main, dir];
  const run = (given) =>
    spawnSync(electron, given, { stdio: "inherit", timeout: 60_000, killSignal: "SIGKILL" }).status;
  process.exitCode = run(args) ?? 1;

  // Extensions need Chromium's sandbox, which Linux gives to neither root nor every distribution's programs.
  const sandboxed =
    process.platform !== "linux" ||
    (process.getuid() !== 0 && spawnSync("unshare", ["--user", "--map-root-user", "true"]).status === 0);
  if (process.exitCode === 0 && sandboxed) {
    const extensions = path.join(dir, "extensions.cjs");
    const preload = path.join(dir, "extension.cjs");
    await esbuild.build({ ...nodeOptions(true), entryPoints: ["tests/electron/extensions.ts"], outfile: extensions });
    await esbuild.build({ ...nodeOptions(false), entryPoints: ["src/preload/extension.ts"], outfile: preload });
    process.exitCode = run([extensions, dir]) ?? 1;
  } else if (!sandboxed) console.log("not run: extensions, as Chromium has no sandbox here");
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
