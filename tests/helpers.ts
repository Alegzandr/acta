import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { KeyFile, MemoryKeyStore } from "../src/core/keys.ts";
import { Store } from "../src/core/store/store.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const action of cleanups.splice(0).reverse()) action();
});

export function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acta-test-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function openStore(dir = tempDir(), keys = new MemoryKeyStore(), legacyDir?: string): Store {
  const legacy = legacyDir ? { dir: legacyDir, keys: [new KeyFile(legacyDir)] } : undefined;
  const store = Store.open({ dir, keys: [keys], ...(legacy && { legacy }) });
  cleanups.push(() => store.close());
  return store;
}

/** A writable copy of the database made by the Rust app 0.7.0. */
export function legacyFixture(): string {
  const dir = path.join(tempDir(), "data");
  fs.cpSync(path.join(import.meta.dirname, "fixtures", "acta-0.7.0"), dir, { recursive: true });
  return dir;
}
