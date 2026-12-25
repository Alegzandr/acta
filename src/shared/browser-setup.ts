/**
 * The profiles of Acta's browser and its extensions (ADR 0026). A profile keeps
 * its own sign-ins. Everything else is set up once: a new profile has it.
 */

/** The one that every browser had before there were several, in the same folder. */
export const MAIN_PROFILE = "main";
export const PROFILES_MAX = 20;
export const PROFILE_NAME_MAX = 40;
export const EXTENSIONS_MAX = 12;

export interface BrowserProfile {
  id: string;
  /** Null: the first one, that nobody named. */
  name: string | null;
}

export interface BrowserExtension {
  id: string;
  name: string;
  version: string;
  /** From a file, it has no updates. */
  source: "store" | "file";
  /** What it may read and change: every site, or these. */
  access: "all" | string[];
  /** Permissions of Chrome that Acta does not have. */
  missing: string[];
  /** The profiles where it is off. */
  off: string[];
  /** A `data:` address. */
  icon: string | null;
  /** A new version that asks for more: it waits for the user. */
  waiting: { version: string; access: "all" | string[]; missing: string[] } | null;
  /** The new version is on the disk, and runs once its browsers were closed. */
  ready: boolean;
  /** Electron could not start it. */
  failed: boolean;
}

export interface BrowserSetup {
  profiles: BrowserProfile[];
  extensions: BrowserExtension[];
  /** False where Chromium runs without its sandbox: Electron then gives extensions nothing to work with. */
  extensionsWork: boolean;
}

/** What is about to be installed, for the user to say yes. */
export interface FoundExtension {
  token: string;
  name: string;
  version: string;
  icon: string | null;
  access: "all" | string[];
  missing: string[];
  /** One with the same id is there: this one takes its place. */
  replaces: string | null;
}

export const FIND_PROBLEMS = [
  /** Neither an address of the store nor an id. */
  "address",
  "unknown",
  "offline",
  "damaged",
  "old",
  "other_kind",
  "full",
] as const;
export type FindProblem = (typeof FIND_PROBLEMS)[number];
export type Found = { found: FoundExtension } | { problem: FindProblem };

/** Of a search for new versions. */
export type UpdateAnswer = "done" | "partly" | "failed";

/** Offered by name to whoever has no extension yet: what works on Dynamics 365 every day. */
export const LEVEL_UP = "bjnkkhimoaclnddigpphpgkfgeggokam";

/** The id in an address of the store, or an id by itself. */
export function storeId(typed: string): string | null {
  const text = typed.trim();
  if (/^[a-p]{32}$/.test(text)) return text;
  const url = URL.parse(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  if (!url || !/^(?:chromewebstore\.google\.com|chrome\.google\.com)$/.test(url.hostname)) return null;
  return /\/([a-p]{32})(?=\/|$)/.exec(url.pathname)?.[1] ?? null;
}

/** A page of an extension asks the user for a text. */
export interface ExtensionAsk {
  id: number;
  extension: string;
  message: string;
  value: string;
}

/** An extension's button beside the address, for one browser. */
export interface ExtensionButton {
  id: string;
  title: string;
  badge: string;
  enabled: boolean;
}

/** What an extension shows beside or over the page. */
export interface ExtensionPanel {
  id: string;
  title: string;
}
