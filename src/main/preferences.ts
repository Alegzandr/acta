import fs from "node:fs";
import path from "node:path";
import { type Preferences, parsePreferences } from "../shared/preferences.ts";
import { errorKind, log } from "./log.ts";

const WRITE_DELAY_MS = 500;

/** Loaded once, written a moment after the last change and at quit. */
export class PreferencesFile {
  readonly #path: string;
  #value: Preferences;
  /** There was no file: nothing has been chosen on this computer yet. */
  readonly isNew: boolean;
  #timer: NodeJS.Timeout | null = null;

  constructor(dir: string) {
    this.#path = path.join(dir, "preferences.json");
    let raw: unknown = null;
    let missing = false;
    try {
      raw = JSON.parse(fs.readFileSync(this.#path, "utf8"));
    } catch (error) {
      missing = errorKind(error) === "ENOENT";
      if (!missing) log(`preferences: not read (${errorKind(error)}), using the defaults`);
    }
    this.#value = parsePreferences(raw);
    this.isNew = missing;
  }

  get value(): Preferences {
    return this.#value;
  }

  update(patch: Partial<Preferences>): Preferences {
    this.#value = parsePreferences({ ...this.#value, ...patch });
    this.#timer ??= setTimeout(() => this.flush(), WRITE_DELAY_MS);
    return this.#value;
  }

  flush(): void {
    if (!this.#timer) return;
    clearTimeout(this.#timer);
    this.#timer = null;
    const partial = `${this.#path}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.#path), { recursive: true });
      fs.writeFileSync(partial, JSON.stringify(this.#value, null, 2), { mode: 0o600 });
      fs.renameSync(partial, this.#path);
    } catch (error) {
      log(`preferences: not written (${errorKind(error)})`);
    }
  }
}
