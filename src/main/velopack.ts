/**
 * Velopack: install, update and uninstall hooks, and applying a package. The
 * updater works on unsigned builds on the three systems, which Electron's own
 * `autoUpdater` does not on macOS.
 */
import { app } from "electron";
import { loadNative } from "../core/native.ts";
import { NO_FOCUS } from "../core/paths.ts";
import { exportCli, removeCli } from "./cli-export.ts";
import { errorKind, log } from "./log.ts";
import type { Installed } from "./update.ts";

type Velopack = typeof import("velopack");
const velopack = () => loadNative<Velopack>("velopack");

/** Must run before anything else: a hook run exits here. */
export function runHooks(): { startedByUpdater: boolean } {
  // Read first: Velopack clears the variable its updater sets.
  const startedByUpdater = process.env.VELOPACK_RESTART !== undefined;
  const guarded = (name: string, action: () => void) => () => {
    try {
      action();
      log(`${name}: done`);
    } catch (error) {
      log(`${name}: failed (${errorKind(error)})`);
    }
  };
  velopack()
    .VelopackApp.build()
    // Applied here instead, silently and behind Acta's own rules.
    .setAutoApplyOnStartup(false)
    .onAfterInstallFastCallback(guarded("install hook", exportCli))
    .onAfterUpdateFastCallback(guarded("update hook", exportCli))
    .onBeforeUninstallFastCallback(guarded("uninstall hook", removeCli))
    .run();
  return { startedByUpdater };
}

/** `null` when this is not an installed app (a build tree, a bare archive). */
export function installed(): Installed | null {
  try {
    const { FileSource, UpdateManager } = velopack();
    const version = new UpdateManager(new FileSource(app.getPath("temp"))).getCurrentVersion();
    return {
      version,
      async apply(dir) {
        const manager = new UpdateManager(new FileSource(dir), {
          AllowVersionDowngrade: false,
          MaximumDeltasBeforeFallback: -1,
        });
        const update = await manager.checkForUpdatesAsync();
        if (!update) throw Object.assign(new Error("nothing"), { code: "nothing to apply" });
        await manager.downloadUpdateAsync(update);
        manager.waitExitThenApplyUpdate(update, true, true, process.argv.includes(NO_FOCUS) ? [NO_FOCUS] : []);
        app.exit(0);
      },
    };
  } catch (error) {
    log(`update: not an installed app (${errorKind(error)})`);
    return null;
  }
}
