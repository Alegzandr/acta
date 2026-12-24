/**
 * Native modules, loaded on first use. The app and the tests take them from
 * `node_modules`; the packaged CLI is a single executable whose modules sit in
 * `native/` beside it (scripts/build.mjs).
 */
import { createRequire } from "node:module";
import path from "node:path";

const cache = new Map<string, unknown>();
let requireFrom: NodeJS.Require | null = null;

/** Called once by the packaged CLI, with the directory of its executable. */
export function useNativeDir(dir: string): void {
  requireFrom = createRequire(path.join(dir, "native", "index.cjs"));
}

export function loadNative<T>(name: string): T {
  let module = cache.get(name);
  if (!module) {
    requireFrom ??= createRequire(
      typeof __filename === "string" ? __filename : path.join(process.cwd(), "package.json"),
    );
    module = requireFrom(name);
    cache.set(name, module);
  }
  return module as T;
}
