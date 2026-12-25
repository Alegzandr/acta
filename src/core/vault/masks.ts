/**
 * What keeps a value the vault gave out from coming back to an agent (ADR
 * 0018, 6): each one is remembered with the forms a page, a server or a
 * command may write it in, and replaced by its name (`[V-12.password]`) in
 * what is read from them. One set for the whole app: another session may drive
 * the browser a value was filled in.
 *
 * Applied where a text comes in, before any cut: what a cut leaves of a value
 * is no longer one of its forms.
 *
 * No regular expression is made of a value: one that is too long throws, and
 * the error says all of it.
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
const LINES_FEW = 50;
/** So many numbers in one call are a list of guesses. */
const TRIES = 10;
/** A longer value is a file, which comes back in few forms. */
const LONG = 8 * 1024;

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

/** As `base64` and PEM files cut it. */
const wrapped = (base64: string, width: number) => base64.replace(new RegExp(`(.{${width}})(?=.)`, "g"), "$1\n");

function encodings(value: string): string[] {
  const bytes = Buffer.from(value);
  const base64 = bytes.toString("base64");
  // What is read of an answer or an output has its ends of lines made alike, and no control character.
  const cleaned = value.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\n\t]/gu, "");
  const forms = [value, cleaned, value.trim(), cleaned.trim(), wrapped(base64, 76), wrapped(base64, 64)];
  if (value.length > LONG) {
    return [...forms, base64, urlSafe(base64), bytes.toString("hex"), JSON.stringify(value).slice(1, -1)];
  }
  forms.push(value.toLowerCase(), value.toUpperCase(), value.replace(/\s+/g, " ").trim());
  // UTF-8 read as Latin-1, as many servers do of a header.
  forms.push(bytes.toString("latin1"));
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

/** Names of what is sealed with the rest of a `.env` and is no secret, then of what is one whatever comes with it. */
const PLAIN_NAME =
  /(?:^|[_\W])(?:host|url|uri|address|port|region|zone|bucket|env|environment|mode|name|user|username|e?mail|from|path|dir|folder|version|level|domain|origin|endpoint|id|timeout|limit|locale|lang|language|tz|timezone)$/i;
const SECRET_NAME = /pass|pwd|secret|token|key|auth|cred|webhook|dsn|private|sign|pin|code|answer|recover/i;
/** Letters with digits, as made at random; `v1beta` and `region1` are not. */
const isRandom = (part: string) =>
  part.length > 20 ||
  (part.length >= 6 && /\d/.test(part) && /[a-z]/i.test(part) && !/^(?:v\d.*|[a-z]+\d{1,2})$/.test(part));
/** An address, a port, a region: on many pages and in many commands. */
export const isOrdinary = (name: string, value: string): boolean =>
  PLAIN_NAME.test(name) &&
  !SECRET_NAME.test(name) &&
  value.length <= 200 &&
  !/[?=]|:\/\/[^/]*@/.test(value) &&
  !value.split(/[^A-Za-z\d]+/).some(isRandom);

/**
 * Where a text comes from: a page of this origin, or a server or a command
 * that an entry was used for. Of the entry's weak values, only those `given`
 * to it are hidden: another one hidden there would confirm a guess.
 */
export type From = { origin: string | null } | { entry: number; given?: ReadonlySet<string> };

interface About {
  entry: number;
  field: string;
  /** Where the entry may be used. */
  sites: readonly string[];
  /** Named by the person, in a `.env` for one: it may be no secret at all. */
  isCustom?: boolean;
}
/** `[V-12.password]` */
export const labelOf = ({ entry, field }: Pick<About, "entry" | "field">) =>
  `[${shortId("vaultEntry", entry)}.${field}]`;
/** What the agent uses to name an element: a value of three digits must not break it. */
const REF = /\be\d{1,8}\b/g;

interface Span {
  at: number;
  end: number;
  label: string;
}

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
      isWeak: isWeak(value) || (about.isCustom === true && isOrdinary(about.field, value)),
    });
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

  /**
   * Every place of every form is found first, and what overlaps is replaced as
   * one: nothing that is written around a value makes it pass.
   */
  hide(text: string, from: From): string {
    this.#expire();
    // A page's text may be hidden twice, and names its elements. A server and a command get no such favour:
    // the agent chooses what is around the value there.
    const names = "origin" in from ? this.#names(text) : [];
    const found: Span[] = [];
    for (const mask of this.#masks) {
      const { label, isWeak } = mask;
      const isHome =
        "entry" in from
          ? mask.entry === from.entry && (!isWeak || (from.given?.has(mask.value) ?? true))
          : isAt(mask, from.origin);
      if (isWeak && !isHome) continue;
      const places = [...mask.forms.flatMap((form) => placesOf(form, text)), ...(isHome ? linesIn(mask, text) : [])];
      for (const place of places) {
        const isName = isWeak && names.some((name) => name.at <= place.at && place.end <= name.end);
        if (!isName) found.push({ ...place, label });
      }
    }
    if (found.length === 0) return text;
    found.sort((a, b) => a.at - b.at || b.end - a.end);
    let out = "";
    let done = 0;
    for (let i = 0; i < found.length; ) {
      const { at } = found[i] as Span;
      let { end, label } = found[i] as Span;
      let longest = end - at;
      for (i++; i < found.length && (found[i] as Span).at < end; i++) {
        const next = found[i] as Span;
        if (next.end - next.at > longest) {
          longest = next.end - next.at;
          label = next.label;
        }
        end = Math.max(end, next.end);
      }
      out += text.slice(done, at) + label;
      done = end;
    }
    return out + text.slice(done);
  }

  /** The labels of what is hidden already, and what names an element. */
  #names(text: string): Place[] {
    const names = [...text.matchAll(REF)].map(({ index, 0: name }) => ({ at: index, end: index + name.length }));
    for (const label of new Set(this.#masks.map((mask) => mask.label))) {
      for (let at = text.indexOf(label); at >= 0; at = text.indexOf(label, at + 1)) {
        names.push({ at, end: at + label.length });
      }
    }
    return names;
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
    const all = strings.join("\0");
    if (this.hide(all, from) === all) return value;
    return walk(value, (text) => this.hide(text, from)) as T;
  }

  /** The entry whose value is in `text`, on a page where it may not be used: `origin`, or nowhere it may be. */
  strayed(text: string, origin: string | null): number | null {
    if (this.isEmpty) return null;
    const found = this.#masks.find(
      (mask) => !mask.isWeak && !isAt(mask, origin) && mask.forms.some((form) => text.includes(form)),
    );
    return found?.entry ?? null;
  }

  /** Whether an agent tries numbers, one of which is the entry's code: it would come back hidden, and be known. */
  isTried(text: string, entry: number): boolean {
    this.#expire();
    if ((text.match(/\d{4,}/g)?.length ?? 0) < TRIES) return false;
    return this.#masks.some((mask) => mask.entry === entry && /^\d{4,}$/.test(mask.value) && text.includes(mask.value));
  }

  /** The entry whose code is in what the agent writes in the browser: its page would show it hidden. */
  tried(text: string): number | null {
    this.#expire();
    return this.#masks.find(({ value }) => /^\d{4,}$/.test(value) && text.includes(value))?.entry ?? null;
  }

  /** Whether one of the entry's values may be guessed: an answer to one use says nothing of the next. */
  isGuessable(entry: number, values: Iterable<string>): boolean {
    const given = new Set(values);
    return this.#masks.some((mask) => mask.entry === entry && mask.isWeak && given.has(mask.value));
  }

  /** Whether a text that went through `hide` had a value in it. */
  shows(text: string): boolean {
    return this.#masks.some(({ label }) => text.includes(label));
  }

  #expire(): void {
    const now = Date.now();
    if (!this.#masks.some(({ until }) => until !== null && until <= now)) return;
    this.#masks = this.#masks.filter(({ until }) => until === null || until > now);
  }
}

type Place = Omit<Span, "label">;
function placesOf(form: string, text: string): Place[] {
  const places: Place[] = [];
  for (let at = text.indexOf(form); at >= 0; at = text.indexOf(form, at + 1))
    places.push({ at, end: at + form.length });
  return places;
}
/** A key has a thousand lines: they are looked for at once, by their first characters. */
function linesIn({ lines }: Mask, text: string): Place[] {
  if (lines.length < LINES_FEW) return lines.flatMap((line) => placesOf(line, text));
  const byStart = Map.groupBy(lines, (line) => line.slice(0, LINE_MIN));
  const places: Place[] = [];
  for (let at = 0; at + LINE_MIN <= text.length; at++) {
    for (const line of byStart.get(text.slice(at, at + LINE_MIN)) ?? []) {
      if (text.startsWith(line, at)) places.push({ at, end: at + line.length });
    }
  }
  return places;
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
