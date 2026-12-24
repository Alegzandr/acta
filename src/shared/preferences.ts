/**
 * `preferences.json`: settings and opaque record ids, never a title, a path or
 * any content, because it lives outside the encrypted database (layout.md 4.7).
 */
import type { Owner } from "../core/model.ts";
import { clampGenerator, DEFAULT_GENERATOR, type GeneratorOptions } from "../core/vault/generator-options.ts";
import type { Route } from "./route.ts";
import { KEPT_MAX, parsePage } from "./sessions.ts";
import { LOCK_AFTER, type LockAfter } from "./vault.ts";

export const THEMES = ["system", "light", "dark"] as const;
export const LANGUAGES = ["en", "fr"] as const;
export type Theme = (typeof THEMES)[number];
export type Language = (typeof LANGUAGES)[number];

export interface Preferences {
  version: 1;
  theme: Theme;
  language: Language;
  /** "auto" turns the GPU process off on machines with 8 GB or less. */
  hardwareAcceleration: "auto" | "on" | "off";
  window: { width: number; height: number; x?: number; y?: number; maximized: boolean };
  sidebarWidth: number;
  sidebarHidden: boolean;
  /** Folded rows of the tree: `P-1`, `E-2`. */
  folded: string[];
  /** Sections folded on every page of their kind: `topic.timeline`. */
  folds: string[];
  /** What a page keeps folded and this one shows: `T-42.closed`, `E-3.overview`. */
  unfolded: string[];
  route: Route | null;
  /** The Files view at the left, the Commits view under the page. */
  filesShown: boolean;
  filesWidth: number;
  filesIgnored: boolean;
  commitsShown: boolean;
  commitsHeight: number;
  /** The width of a commit's details. 0: a share of the view. */
  commitsDetails: number;
  /** Without use, the vault locks after this. */
  vaultLock: LockAfter;
  vaultGenerator: GeneratorOptions;
  /** The tool window at the right. */
  toolsShown: boolean;
  toolsWidth: number;
  terminalTextSize: number;
  /** Pages whose Claude Code session ran when Acta last quit. */
  sessions: string[];
  /** Set while they start again, and still set after a crash in between. */
  resuming: boolean;
  /** Each start of a page's session is a new conversation. */
  newConversations: boolean;
  /** Flash the taskbar when a session waits (Windows). */
  flashWaiting: boolean;
  /** Editors show the Markdown source of everything. */
  editorSource: boolean;
  /** What opening a file in another app does was said once. */
  openNoticeSeen: boolean;
}

export const DEFAULTS: Preferences = {
  version: 1,
  theme: "system",
  language: "en",
  hardwareAcceleration: "auto",
  window: { width: 1440, height: 900, maximized: false },
  sidebarWidth: 256,
  sidebarHidden: false,
  folded: [],
  folds: [],
  unfolded: [],
  route: null,
  filesShown: false,
  filesWidth: 280,
  filesIgnored: false,
  commitsShown: false,
  commitsHeight: 340,
  commitsDetails: 0,
  vaultLock: "30m",
  vaultGenerator: DEFAULT_GENERATOR,
  toolsShown: false,
  toolsWidth: 648,
  terminalTextSize: 13,
  sessions: [],
  resuming: false,
  newConversations: false,
  flashWaiting: false,
  editorSource: false,
  openNoticeSeen: false,
};

export const TERMINAL_TEXT_SIZES = { min: 11, max: 18 };

const pick = <T extends string>(allowed: readonly T[], value: unknown, fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;
const number = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Record ids and fixed keys only: nothing else has a place in the file. */
const strings = (value: unknown, allowed: RegExp): string[] =>
  Array.isArray(value) ? value.filter((key) => typeof key === "string" && allowed.test(key)) : [];
const UNFOLDED_MAX = 200;

function route(value: unknown): Route | null {
  if (!isObject(value)) return null;
  const { page, id } = value;
  if (page === "settings" || page === "contacts" || page === "trash") return { page };
  if (page === "questions" || page === "knowledge") {
    const { owner } = value;
    if (!isObject(owner) || !["project", "epic", "topic"].includes(owner.level as string)) return null;
    return Number.isSafeInteger(owner.id) ? { page, owner: { level: owner.level, id: owner.id } as Owner } : null;
  }
  if (page === "vault" && id === null) return { page, id };
  const known = ["project", "epic", "topic", "inbox", "contact", "vault", "vaultEntry", "kb", "transcript"].includes(
    page as string,
  );
  return known && Number.isSafeInteger(id) ? ({ page, id } as Route) : null;
}

/** Whatever the file holds, a usable value: each wrong field takes its default. */
export function parsePreferences(value: unknown): Preferences {
  const v = isObject(value) ? value : {};
  const w = isObject(v.window) ? v.window : {};
  const position = Number.isSafeInteger(w.x) && Number.isSafeInteger(w.y) ? { x: w.x as number, y: w.y as number } : {};
  return {
    version: 1,
    theme: pick(THEMES, v.theme, DEFAULTS.theme),
    language: pick(LANGUAGES, v.language, DEFAULTS.language),
    hardwareAcceleration: pick(["auto", "on", "off"], v.hardwareAcceleration, "auto"),
    window: {
      width: number(w.width, 880, 16_384, DEFAULTS.window.width),
      height: number(w.height, 560, 16_384, DEFAULTS.window.height),
      maximized: w.maximized === true,
      ...position,
    },
    sidebarWidth: number(v.sidebarWidth, 200, 1200, DEFAULTS.sidebarWidth),
    sidebarHidden: v.sidebarHidden === true,
    folded: strings(v.folded, /^[PE]-\d+$/),
    folds: strings(v.folds, /^(?:project|epic|topic|contact)\.[a-z]+$/),
    unfolded: strings(v.unfolded, /^[PETC]-\d+\.[a-z]+$/).slice(-UNFOLDED_MAX),
    route: route(v.route),
    filesShown: v.filesShown === true,
    filesWidth: number(v.filesWidth, 200, 1200, DEFAULTS.filesWidth),
    filesIgnored: v.filesIgnored === true,
    commitsShown: v.commitsShown === true,
    commitsHeight: number(v.commitsHeight, 160, 2400, DEFAULTS.commitsHeight),
    commitsDetails: v.commitsDetails === 0 ? 0 : number(v.commitsDetails, 300, 520, DEFAULTS.commitsDetails),
    vaultLock: pick(LOCK_AFTER, v.vaultLock, DEFAULTS.vaultLock),
    vaultGenerator: clampGenerator(v.vaultGenerator),
    toolsShown: v.toolsShown === true,
    toolsWidth: number(v.toolsWidth, 320, 2400, DEFAULTS.toolsWidth),
    terminalTextSize: Math.round(
      number(v.terminalTextSize, TERMINAL_TEXT_SIZES.min, TERMINAL_TEXT_SIZES.max, DEFAULTS.terminalTextSize),
    ),
    sessions: Array.isArray(v.sessions)
      ? [...new Set(v.sessions.filter((page) => parsePage(page) !== null))].slice(0, KEPT_MAX)
      : [],
    resuming: v.resuming === true,
    newConversations: v.newConversations === true,
    flashWaiting: v.flashWaiting === true,
    editorSource: v.editorSource === true,
    openNoticeSeen: v.openNoticeSeen === true,
  };
}
