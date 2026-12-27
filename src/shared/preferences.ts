/**
 * `preferences.json`: settings and opaque record ids, never a title, a path or
 * any content, because it lives outside the encrypted database (layout.md 4.7).
 */
import { clampGenerator, DEFAULT_GENERATOR, type GeneratorOptions } from "../core/vault/generator-options.ts";
import { type StoredLayout, tidyStored, withoutPages } from "./layout.ts";
import { type KeptPlaces, parsePlaces } from "./places.ts";
import { type Provider, parseProviders } from "./providers.ts";
import { KEPT_MAX, parseKept } from "./sessions.ts";
import { LOCK_AFTER, type LockAfter } from "./vault.ts";
import { MODELS, SPOKEN, VOICE_DEFAULTS, type VoicePreferences } from "./voice.ts";

export const THEMES = ["system", "light", "dark"] as const;
/** Of what is read: timelines, notes, documents. */
export const TEXT_SIZES = ["small", "default", "large"] as const;
export const ZOOMS = [90, 100, 110, 125, 150, 175, 200] as const;
export const LANGUAGES = ["en", "fr"] as const;
export type Theme = (typeof THEMES)[number];
export type TextSize = (typeof TEXT_SIZES)[number];
export type Language = (typeof LANGUAGES)[number];

/** The first of the system's languages that Acta speaks ("fr-CA" is "fr"), else English. */
export const languageOf = (system: readonly string[]): Language =>
  system.flatMap((tag) => LANGUAGES.filter((one) => one === tag.toLowerCase().split(/[-_]/)[0]))[0] ?? "en";

export interface Preferences {
  version: 1;
  theme: Theme;
  language: Language;
  /** "auto" turns the GPU process off on machines with 8 GB or less. */
  hardwareAcceleration: "auto" | "on" | "off";
  /** The agents in use, the one that starts by default first (ADR 0023). One that is not here is not shown. */
  providers: Provider[];
  window: { width: number; height: number; x?: number; y?: number; maximized: boolean };
  /** Areas, views, page groups and their tabs. Null: a new install. */
  layout: StoredLayout | null;
  /** Where the pages of the open tabs were left. */
  places: KeptPlaces;
  /** Of the whole window, in percent. */
  zoom: number;
  textSize: TextSize;
  /** Folded rows of the tree: `P-1`, `E-2`. */
  folded: string[];
  /** Sections folded on every page of their kind: `topic.timeline`. */
  folds: string[];
  /** What a page keeps folded and this one shows: `T-42.closed`, `E-3.overview`. */
  unfolded: string[];
  /** The Files view shows what git ignores too. */
  filesIgnored: boolean;
  /** The width of a commit's details. 0: a share of the view. */
  commitsDetails: number;
  /** Without use, the vault locks after this. */
  vaultLock: LockAfter;
  vaultGenerator: GeneratorOptions;
  terminalTextSize: number;
  /** What ran when Acta last quit: `T-12`, `T-12:codex` (`parseKept`). */
  sessions: string[];
  /** Set while they start again, and still set after a crash in between. */
  resuming: boolean;
  /** Each start of a page's session is a new conversation. */
  newConversations: boolean;
  /** Claude Code is left as it is when Acta starts. */
  keepClaudeVersion: boolean;
  /** Flash the taskbar when a session waits (Windows). */
  flashWaiting: boolean;
  /** The status bar leaves the plan's limits out. */
  hideUsage: boolean;
  /** Editors show the Markdown source of everything. */
  editorSource: boolean;
  /** The user opened claude.ai here once: from then on the chat opens by itself. */
  chatStarted: boolean;
  /** The help on signing in there was read. */
  chatHelpRead: boolean;
  /** What opening a file in another app does was said once. */
  openNoticeSeen: boolean;
  voice: VoicePreferences;
  /** The version that ran last. Null: none that wrote it down. */
  lastVersion: string | null;
}

export const DEFAULTS: Preferences = {
  version: 1,
  theme: "system",
  language: "en",
  hardwareAcceleration: "auto",
  providers: ["claude"],
  window: { width: 1440, height: 900, maximized: false },
  layout: null,
  places: {},
  zoom: 100,
  textSize: "default",
  folded: [],
  folds: [],
  unfolded: [],
  filesIgnored: false,
  commitsDetails: 0,
  vaultLock: "30m",
  vaultGenerator: DEFAULT_GENERATOR,
  terminalTextSize: 13,
  sessions: [],
  resuming: false,
  newConversations: false,
  keepClaudeVersion: false,
  flashWaiting: false,
  hideUsage: false,
  editorSource: false,
  chatStarted: false,
  chatHelpRead: false,
  openNoticeSeen: false,
  voice: VOICE_DEFAULTS,
  lastVersion: null,
};

export const TERMINAL_TEXT_SIZES = { min: 11, max: 18 };

const pick = <T extends string | number>(allowed: readonly T[], value: unknown, fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;
const number = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Acta 0.7 spells the field differently. */
const lastVersion = (v: Record<string, unknown>): string | null => {
  const last = v.lastVersion ?? v.last_version;
  return typeof last === "string" && /^\d+\.\d+\.\d+(?:-[\w.]{1,20})?$/.test(last) ? last : null;
};

/** Record ids and fixed keys only: nothing else has a place in the file. */
const strings = (value: unknown, allowed: RegExp): string[] =>
  Array.isArray(value) ? value.filter((key) => typeof key === "string" && allowed.test(key)) : [];
const UNFOLDED_MAX = 200;

/** Whatever the file holds, a usable value: each wrong field takes its default. */
export function parsePreferences(value: unknown): Preferences {
  const v = isObject(value) ? value : {};
  const w = isObject(v.window) ? v.window : {};
  // What 0.7 wrote.
  const { voice_engine: engine, voice_model: model, voice_language: language, voice_no_gpu: noGpu } = v;
  const voice = isObject(v.voice) ? v.voice : { engine, model, language, gpu: !noGpu };
  const position = Number.isSafeInteger(w.x) && Number.isSafeInteger(w.y) ? { x: w.x as number, y: w.y as number } : {};
  return {
    version: 1,
    theme: pick(THEMES, v.theme, DEFAULTS.theme),
    language: pick(LANGUAGES, v.language, DEFAULTS.language),
    hardwareAcceleration: pick(["auto", "on", "off"], v.hardwareAcceleration, "auto"),
    providers: parseProviders(v.providers),
    window: {
      width: number(w.width, 880, 16_384, DEFAULTS.window.width),
      height: number(w.height, 560, 16_384, DEFAULTS.window.height),
      maximized: w.maximized === true,
      ...position,
    },
    layout: v.layout === null || v.layout === undefined ? null : tidyStored(v.layout),
    places: parsePlaces(v.places),
    zoom: pick<number>(ZOOMS, v.zoom, DEFAULTS.zoom),
    textSize: pick(TEXT_SIZES, v.textSize, DEFAULTS.textSize),
    folded: strings(v.folded, /^[PE]-\d+$/),
    folds: strings(v.folds, /^(?:project|epic|topic|contact)\.[a-z]+$/),
    unfolded: strings(v.unfolded, /^[PETC]-\d+\.[a-z]+$/).slice(-UNFOLDED_MAX),
    filesIgnored: v.filesIgnored === true,
    commitsDetails: v.commitsDetails === 0 ? 0 : number(v.commitsDetails, 300, 520, DEFAULTS.commitsDetails),
    vaultLock: pick(LOCK_AFTER, v.vaultLock, DEFAULTS.vaultLock),
    vaultGenerator: clampGenerator(v.vaultGenerator),
    terminalTextSize: Math.round(
      number(v.terminalTextSize, TERMINAL_TEXT_SIZES.min, TERMINAL_TEXT_SIZES.max, DEFAULTS.terminalTextSize),
    ),
    sessions: Array.isArray(v.sessions)
      ? [...new Set(v.sessions.filter((one) => parseKept(one) !== null))].slice(0, KEPT_MAX)
      : [],
    resuming: v.resuming === true,
    newConversations: v.newConversations === true,
    keepClaudeVersion: v.keepClaudeVersion === true,
    flashWaiting: v.flashWaiting === true,
    hideUsage: v.hideUsage === true,
    editorSource: v.editorSource === true,
    chatStarted: v.chatStarted === true,
    chatHelpRead: v.chatHelpRead === true,
    openNoticeSeen: v.openNoticeSeen === true,
    voice: {
      engine: voice.engine === "whisper" || voice.engine === "off" ? voice.engine : null,
      model: MODELS.find((model) => model === voice.model) ?? null,
      language: pick(SPOKEN, voice.language, VOICE_DEFAULTS.language),
      gpu: voice.gpu !== false,
    },
    lastVersion: lastVersion(v),
  };
}

/** What names a record goes with the records. */
export const forgetRecords = ({ layout }: Preferences): Partial<Preferences> => ({
  ...{ folded: [], unfolded: [], places: {}, sessions: [], resuming: false },
  layout: layout && withoutPages(layout),
});
