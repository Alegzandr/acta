/**
 * What keeps a value the vault gave out from coming back to an agent (ADR
 * 0018, 6): each one is remembered with the forms a page, a server or a
 * command may write it in, and replaced by its name (`[V-12.password]`) in
 * what is read from them. One set for the whole app: another session may drive
 * the browser a value was filled in.
 *
 * Applied where a text comes in, before any cut: what a cut leaves of a value
 * is no longer one of its forms.
 */
import { shortId } from "../model.ts";
import { siteMatches } from "./site.ts";

/** The most values it hides. None is ever dropped: once full, no other value is given out before a restart. */
export const MASKS_MAX = 400;
/** One-time codes at once, apart from the values. */
const CODES_MAX = 64;
/** A site takes a code a little late; hidden for good, six digits would hide ordinary numbers. */
export const CODE_AFTER_MS = 5 * 60_000;
/** A shorter form is in ordinary text everywhere. */
const FORM_MIN = 3;
/** Of a value of several lines, each is hidden too where it was given: a program may indent or number them. */
const LINE_MIN = 8;
const LINES_MAX = 2_000;
const PATTERNS_MAX = 32;

/** What each percent-encoder leaves as it is, besides letters and digits. */
const KEPT = [
  // RFC 3986, `encodeURIComponent`, `encodeURI`.
  { kept: "-._~", plus: false },
  { kept: "-_.!~*'()", plus: false },
  { kept: "-_.!~*'();/?:@&=+$,#", plus: false },
  // A form: a space is `+`.
  { kept: "*-._", plus: true },
];

function percent(value: Buffer, kept: string, plus: boolean, upper: boolean): string {
  let out = "";
  for (const byte of value) {
    const char = String.fromCharCode(byte);
    if (/[A-Za-z0-9]/.test(char) || kept.includes(char)) out += char;
    else if (char === " " && plus) out += "+";
    else {
      const hex = byte.toString(16).padStart(2, "0");
      out += `%${upper ? hex.toUpperCase() : hex}`;
    }
  }
  return out;
}

/** What the value looks like inside a longer base64 text, after `before` other bytes. */
function base64Core(value: Buffer, before: number): string {
  const bytes = Buffer.concat([Buffer.alloc(before), value]);
  return bytes.toString("base64").slice(Math.ceil((before * 8) / 6), Math.floor((bytes.length * 8) / 6));
}

/** As web pages and programs that write JSON for them do. */
const ENTITIES: Record<string, string[]> = {
  "&": ["&amp;", "&#38;", "&#x26;"],
  "<": ["&lt;", "&#60;", "&#x3c;"],
  ">": ["&gt;", "&#62;", "&#x3e;"],
  '"': ["&quot;", "&#34;", "&#x22;"],
  "'": ["&#39;", "&#x27;", "&apos;"],
};
const entities = (text: string, way: number) => text.replace(/[&<>"']/g, (char) => ENTITIES[char]?.[way] ?? char);
/** `\u003c`, and `\u00e9` when `all`. */
const escaped = (text: string, all: boolean) =>
  text.replace(all ? /[&<>'\u0080-\uffff]/g : /[&<>\u2028\u2029]/g, (char) => {
    return `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });

const urlSafe = (base64: string) => base64.replaceAll("+", "-").replaceAll("/", "_");

/** The value and its encodings, each once. */
export function formsOf(given: string): string[] {
  const written = [given, given.normalize("NFC"), given.normalize("NFD")];
  return [...new Set([...new Set(written)].flatMap(encodings))].filter((form) => form.length >= FORM_MIN);
}

function encodings(value: string): string[] {
  const bytes = Buffer.from(value);
  const forms = [value, value.toLowerCase(), value.toUpperCase(), value.replace(/\s+/g, " ").trim()];
  const base64 = bytes.toString("base64");
  for (const form of [base64, base64.replace(/=+$/, ""), ...[0, 1, 2].map((before) => base64Core(bytes, before))]) {
    forms.push(form, urlSafe(form));
  }
  forms.push(bytes.toString("hex"), bytes.toString("hex").toUpperCase());
  for (const { kept, plus } of KEPT) {
    for (const upper of [true, false]) {
      const once = percent(bytes, kept, plus, upper);
      forms.push(once, once.replaceAll("%", "%25"));
    }
  }
  const json = JSON.stringify(value).slice(1, -1);
  forms.push(json, escaped(json, false), escaped(json, true), JSON.stringify(json).slice(1, -1));
  forms.push(entities(value, 0), entities(value, 1), entities(value, 2), entities(value, 0).replaceAll("&#39;", "'"));
  const wide = Buffer.from(value, "utf16le");
  for (const text of [wide.toString("base64"), Buffer.from(wide).swap16().toString("base64")]) {
    forms.push(text, text.replace(/=+$/, ""));
  }
  return forms;
}

/** Of a value of several lines. The first and last lines of a PEM file are the same in all of them. */
export function linesOf(value: string): string[] {
  const lines = value.split(/\r?\n/).slice(0, LINES_MAX);
  if (lines.length < 2) return [];
  return [...new Set(lines.map((line) => line.trim()))].filter(
    (line) => line.length >= LINE_MIN && !line.startsWith("-----"),
  );
}

/**
 * Short, or one plain word: it is in ordinary text, and whoever sees it hidden
 * there has guessed it. It is hidden only where it was given.
 */
export const isWeak = (value: string): boolean =>
  value.length < 8 || (value.length < 12 && /^(?:[a-z]+|\d+)$/i.test(value));

/** Where a text comes from: a page of this origin, or a server or a command that an entry was used for. */
export type From = { origin: string | null } | { entry: number };

interface About {
  entry: number;
  field: string;
  /** Where the entry may be used. */
  sites: readonly string[];
}
/** `[V-12.password]` */
export const labelOf = ({ entry, field }: Pick<About, "entry" | "field">) =>
  `[${shortId("vaultEntry", entry)}.${field}]`;
const LABEL = String.raw`\[V-\d+\.[^\]\n]{1,60}\]`;
/** What the agent uses to name an element: a value of three digits must not break it. */
const REF = String.raw`\be\d+\b`;

interface Mask extends About {
  label: string;
  value: string;
  forms: string[];
  lines: string[];
  /** When a one-time code stops being hidden. */
  until: number | null;
  isWeak: boolean;
}

export class Masks {
  #masks: Mask[] = [];
  /** By what is hidden together, made when first needed. */
  readonly #patterns = new Map<string, { pattern: RegExp; labels: Map<string, string> }>();

  /** False, and nothing kept, when it is full. `validMs`: of a one-time code. */
  remember(about: About, value: string, validMs?: number): boolean {
    this.#expire();
    const label = labelOf(about);
    const until = validMs === undefined ? null : Date.now() + validMs + CODE_AFTER_MS;
    const known = this.#masks.find((mask) => mask.label === label && mask.value === value);
    if (known) {
      known.until = known.until === null || until === null ? null : Math.max(known.until, until);
      known.sites = [...new Set([...known.sites, ...about.sites])];
      return true;
    }
    const alike = this.#masks.filter((mask) => (mask.until === null) === (until === null));
    if (alike.length >= (until === null ? MASKS_MAX : CODES_MAX)) return false;
    this.#masks.push({
      ...about,
      label,
      value,
      forms: formsOf(value),
      lines: linesOf(value),
      until,
      isWeak: isWeak(value),
    });
    this.#patterns.clear();
    return true;
  }

  /** No other value can be hidden. */
  get full(): boolean {
    return this.#masks.filter(({ until }) => until === null).length >= MASKS_MAX;
  }

  get isEmpty(): boolean {
    this.#expire();
    return this.#masks.length === 0;
  }

  hide(text: string, from: From): string {
    const there = this.#in(text, from);
    if (there.length === 0) return text;
    const key = there.map(({ label, value }) => `${label} ${value}`).join("\n");
    const { pattern, labels } = this.#patterns.get(key) ?? this.#compile(key, there);
    // In one pass: a value is never looked for in the name of another.
    return text.replace(pattern, (found) => labels.get(found) ?? found);
  }

  /** The same in every string of what DevTools answered. */
  hideIn<T>(value: T, from: From): T {
    if (this.isEmpty) return value;
    const strings: string[] = [];
    walk(value, (text) => {
      strings.push(text);
      return text;
    });
    // A page has thousands of strings, and nearly always none of the forms.
    if (this.#in(strings.join("\0"), from).length === 0) return value;
    return walk(value, (text) => this.hide(text, from)) as T;
  }

  /** The entry whose value is in `text`, on a page where it may not be used: `origin`, or nowhere it may be. */
  strayed(text: string, origin: string | null): number | null {
    if (this.isEmpty) return null;
    const found = this.#in(text, { origin }).find((mask) => !mask.isWeak && !isAt(mask, origin));
    return found?.entry ?? null;
  }

  /** Whether a text that went through `hide` had a value in it. */
  shows(text: string): boolean {
    return this.#masks.some(({ label }) => text.includes(label));
  }

  /** The masks with a form in the text. */
  #in(text: string, from: From): Mask[] {
    this.#expire();
    return this.#masks.filter((mask) => {
      const isHome = "entry" in from ? mask.entry === from.entry : isAt(mask, from.origin);
      const has = (form: string) => text.includes(form);
      return (
        (!mask.isWeak && mask.forms.some(has)) || (isHome && [mask.forms, mask.lines].some((all) => all.some(has)))
      );
    });
  }

  #compile(key: string, masks: Mask[]) {
    const labels = new Map<string, string>();
    for (const { forms, lines, label } of masks) {
      for (const form of [...forms, ...lines]) if (!labels.has(form)) labels.set(form, label);
    }
    // The longest first: one that holds another is replaced before it.
    const forms = [...labels.keys()].sort((a, b) => b.length - a.length).map((form) => RegExp.escape(form));
    const compiled = { pattern: new RegExp([LABEL, ...forms, REF].join("|"), "g"), labels };
    if (this.#patterns.size >= PATTERNS_MAX) this.#patterns.clear();
    this.#patterns.set(key, compiled);
    return compiled;
  }

  #expire(): void {
    const now = Date.now();
    if (!this.#masks.some(({ until }) => until !== null && until <= now)) return;
    this.#masks = this.#masks.filter(({ until }) => until === null || until > now);
    this.#patterns.clear();
  }
}

const isAt = ({ sites }: Mask, origin: string | null) =>
  origin !== null && sites.some((site) => siteMatches(site, origin));

function walk(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((one) => walk(one, change));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, walk(one, change)]));
}

/** The app's. */
export const appMasks = new Masks();
