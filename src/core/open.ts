/** Where this user's store is and who keeps its key: one answer for the app, the CLI and the MCP server. */
import type { OpenConfig } from "./db.ts";
import { KeyFile, LEGACY_KEYCHAIN_ACCOUNT, osKeyStores } from "./keys.ts";
import { baseDirsFromEnv, currentOs, dataDir, legacyDataDir } from "./paths.ts";

/**
 * `released` for a build that people install. A development build keeps its key
 * in a file when `ACTA_DEV_KEY_FILE=1` and so stays away from the user's
 * keychain; a released one that sees the variable opens nothing, so that a test
 * pointed at it by mistake can never reach real data.
 */
export function userStore({ released }: { released: boolean }): OpenConfig {
  const base = baseDirsFromEnv();
  const dir = dataDir(currentOs, base);
  const legacy = legacyDataDir(currentOs, base);
  if (process.env.ACTA_DEV_KEY_FILE === "1") {
    if (released) throw new Error("ACTA_DEV_KEY_FILE is for development builds: unset it to use your Acta data");
    return { dir, keys: [new KeyFile(dir)], legacy: { dir: legacy, keys: [new KeyFile(legacy)] } };
  }
  return {
    dir,
    keys: osKeyStores(currentOs, dir),
    legacy: { dir: legacy, keys: osKeyStores(currentOs, legacy, LEGACY_KEYCHAIN_ACCOUNT) },
  };
}
