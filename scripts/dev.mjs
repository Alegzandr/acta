/** Rebuilds on change: reloads the page, restarts the app when the main process changed. */
import { spawn } from "node:child_process";
import electron from "electron";
import * as esbuild from "esbuild";
import * as vite from "vite";
import { build, mainBuilds, pageConfigs, root } from "./build.mjs";

let app = null;
let restarting = false;
function start() {
  if (app) {
    restarting = true;
    app.kill();
    return;
  }
  app = spawn(electron, [root], { stdio: "inherit", env: { ACTA_DEV_KEY_FILE: "1", ...process.env } });
  app.on("exit", () => {
    app = null;
    if (!restarting) process.exit(0);
    restarting = false;
    start();
  });
}

await build({ dev: true });
start();
for (const options of mainBuilds(true)) {
  let first = true;
  const restart = {
    name: "restart",
    setup: (b) =>
      b.onEnd(({ errors }) => {
        if (!first && errors.length === 0) start();
        first = false;
      }),
  };
  const context = await esbuild.context({ ...options, plugins: [...options.plugins, restart] });
  await context.watch();
}
for (const config of pageConfigs(true)) await vite.build({ ...config, build: { ...config.build, watch: {} } });
