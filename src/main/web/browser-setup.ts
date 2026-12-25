/**
 * The profiles of the browser and its extensions, as the encrypted database
 * keeps them: their names say who the user works for. The files of the
 * extensions, which anyone can download, are in the browser's own folder.
 */
import { randomBytes } from "node:crypto";
import { cleanName } from "../../core/browser/extensions/manifest.ts";
import type { Store } from "../../core/store/store.ts";
import {
  type BrowserProfile,
  type BrowserSetup,
  MAIN_PROFILE,
  PROFILE_NAME_MAX,
  PROFILES_MAX,
} from "../../shared/browser-setup.ts";
import { errorKind, log } from "../log.ts";

const SETUP = "browser.setup";
/** Then the id of an extension. */
const KEPT = "browser.extension.";
/** Of one extension's settings. Beyond, each profile has its own. */
const SETTINGS_MAX = 2 * 1024 * 1024;
const WRITE_MS = 1_000;

/** An extension, with what only this process needs. */
export interface Installed {
  id: string;
  name: string;
  version: string;
  /** Of its files: another one at each install, the same version included. */
  folder: string;
  source: "store" | "file";
  /** Its author's public key. */
  key: string;
  asks: string[];
  access: "all" | string[];
  missing: string[];
  off: string[];
  icon: string | null;
  popup: string | null;
  hasButton: boolean;
  panel: string | null;
  options: string | null;
  waiting: BrowserSetup["extensions"][number]["waiting"];
}

export type Area = "local" | "sync";
export const isArea = (value: unknown): value is Area => value === "local" || value === "sync";
type Values = Record<string, unknown>;

/** What an extension keeps, whatever the profile. */
export interface Kept {
  /** Null: it has not said yet, or they are not shared. */
  settings: Record<Area, Values> | null;
  /** They were too much once: each profile has its own from then on. */
  apart: boolean;
  menus: Values[];
  /** The version that each profile last ran. */
  ran: Record<string, string>;
}

interface Written {
  profiles: BrowserProfile[];
  extensions: Installed[];
  /** The one used last. */
  last: string;
  checkedAt: number;
}

const NEW: Written = { profiles: [{ id: MAIN_PROFILE, name: null }], extensions: [], last: MAIN_PROFILE, checkedAt: 0 };

export class SetupBook {
  readonly #store: Store;
  readonly #changed: () => void;
  readonly #kept = new Map<string, Kept>();
  readonly #unwritten = new Set<string>();
  #timer: NodeJS.Timeout | undefined;
  #now: Written;

  constructor(store: Store, changed: () => void) {
    this.#store = store;
    this.#changed = changed;
    this.#now = { ...NEW, ...parsed<Partial<Written>>(store.localValue(SETUP)) };
  }

  // ---- profiles ----

  get profiles(): readonly BrowserProfile[] {
    return this.#now.profiles;
  }

  has(profile: unknown): profile is string {
    return this.#now.profiles.some(({ id }) => id === profile);
  }

  /** The one used last: a new browser starts there. */
  get last(): string {
    return this.has(this.#now.last) ? this.#now.last : MAIN_PROFILE;
  }

  used(profile: string): void {
    if (this.has(profile) && profile !== this.#now.last) this.#write({ last: profile });
  }

  /** Null at the limit, or without a name. */
  addProfile(typed: string): string | null {
    const name = this.#nameFor(typed, null);
    if (!name || this.#now.profiles.length >= PROFILES_MAX) return null;
    const id = randomBytes(8).toString("hex");
    this.#write({ profiles: [...this.#now.profiles, { id, name }] });
    return id;
  }

  renameProfile(profile: string, typed: string): boolean {
    const name = this.#nameFor(typed, profile);
    if (!name || !this.has(profile)) return false;
    this.#write({ profiles: this.#now.profiles.map((one) => (one.id === profile ? { ...one, name } : one)) });
    return true;
  }

  /** Never the first one. */
  removeProfile(profile: string): boolean {
    if (profile === MAIN_PROFILE || !this.has(profile)) return false;
    this.#write({
      profiles: this.#now.profiles.filter(({ id }) => id !== profile),
      extensions: this.#now.extensions.map((one) => ({ ...one, off: one.off.filter((id) => id !== profile) })),
    });
    this.forgetRuns(profile);
    return true;
  }

  /** Nothing is left there of what the extensions kept: they start as in a new profile. */
  forgetRuns(profile: string): void {
    for (const { id } of this.#now.extensions) {
      const { [profile]: _, ...ran } = this.kept(id).ran;
      this.keep(id, { ran });
    }
  }

  /** Two with the same name could not be told apart. Agents read it between quotes. */
  #nameFor(typed: string, own: string | null): string | null {
    const name = cleanName(typed.replaceAll('"', ""), PROFILE_NAME_MAX);
    const taken = this.#now.profiles.some((one) => one.id !== own && one.name?.toLowerCase() === name.toLowerCase());
    return name && !taken ? name : null;
  }

  // ---- extensions ----

  get extensions(): readonly Installed[] {
    return this.#now.extensions;
  }

  extension(id: string): Installed | undefined {
    return this.#now.extensions.find((one) => one.id === id);
  }

  /** Those that run in this profile. */
  in(profile: string): Installed[] {
    return this.#now.extensions.filter(({ off }) => !off.includes(profile));
  }

  /** In the place of the one with its id, or after the others. */
  install(extension: Installed): void {
    const { extensions } = this.#now;
    const there = extensions.some(({ id }) => id === extension.id);
    this.#write({
      extensions: there
        ? extensions.map((one) => (one.id === extension.id ? extension : one))
        : [...extensions, extension],
    });
  }

  change(id: string, patch: Partial<Installed>): void {
    const extension = this.extension(id);
    if (extension) this.install({ ...extension, ...patch });
  }

  removeExtension(id: string): void {
    this.#write({ extensions: this.#now.extensions.filter((one) => one.id !== id) });
    this.#kept.delete(id);
    this.#unwritten.delete(id);
    this.#save(KEPT + id, null);
  }

  get checkedAt(): number {
    return this.#now.checkedAt;
  }

  checked(at: number): void {
    this.#write({ checkedAt: at });
  }

  // ---- what an extension keeps ----

  kept(id: string): Kept {
    let kept = this.#kept.get(id);
    if (!kept) {
      kept = {
        settings: null,
        apart: false,
        menus: [],
        ran: {},
        ...parsed<Partial<Kept>>(this.#store.localValue(KEPT + id)),
      };
      this.#kept.set(id, kept);
    }
    return kept;
  }

  /** Written a little later: some write at each click. */
  keep(id: string, patch: Partial<Kept>): void {
    if (!this.extension(id)) return;
    this.#kept.set(id, { ...this.kept(id), ...patch });
    this.#unwritten.add(id);
    this.#timer ??= setTimeout(() => this.flush(), WRITE_MS);
  }

  /** False when they are too much to be kept for every profile: each has its own from then on. */
  keepSettings(id: string, settings: Record<Area, Values>): boolean {
    if (this.kept(id).apart) return false;
    if (JSON.stringify(settings).length > SETTINGS_MAX) {
      this.keep(id, { settings: null, apart: true });
      return false;
    }
    this.keep(id, { settings });
    return true;
  }

  flush(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    for (const id of this.#unwritten) this.#save(KEPT + id, JSON.stringify(this.kept(id)));
    this.#unwritten.clear();
  }

  #write(patch: Partial<Written>): void {
    this.#now = { ...this.#now, ...patch };
    this.#save(SETUP, JSON.stringify(this.#now));
    this.#changed();
  }

  #save(key: string, value: string | null): void {
    try {
      if (this.#store.writable) this.#store.setLocalValue(key, value);
    } catch (error) {
      log(`web: the browser's setup was not kept (${errorKind(error)})`);
    }
  }
}

function parsed<T extends object>(text: string | null): T | null {
  try {
    const value: unknown = JSON.parse(text ?? "null");
    return typeof value === "object" && !Array.isArray(value) ? (value as T) : null;
  } catch {
    return null;
  }
}
