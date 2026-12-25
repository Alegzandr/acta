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

/** The most values it hides. None is ever dropped: once full, no other value is given out before a restart. */
export const MASKS_MAX = 200;
/** One-time codes at once, apart from the values. */
const CODES_MAX = 64;
/** A site takes a code a little late; hidden for good, six digits would hide ordinary numbers. */
export const CODE_AFTER_MS = 5 * 60_000;
/** A shorter form is in ordinary text everywhere. */
const FORM_MIN = 3;
/** Of a value of several lines, each is a form too: a program may indent or number them. */
const LINE_MIN = 8;
const LINES_MAX = 2_000;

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

const urlSafe = (base64: string) => base64.replaceAll("+", "-").replaceAll("/", "_");

/** The value and its encodings, each once. */
export function formsOf(value: string): string[] {
  const bytes = Buffer.from(value);
  const forms = [value, value.toLowerCase(), value.toUpperCase(), value.replace(/\s+/g, " ").trim()];
  const base64 = bytes.toString("base64");
  for (const form of [base64, base64.replace(/=+$/, ""), ...[0, 1, 2].map((before) => base64Core(bytes, before))]) {
    forms.push(form, urlSafe(form));
  }
  forms.push(bytes.toString("hex"), bytes.toString("hex").toUpperCase());
  for (const { kept, plus } of KEPT) {
    for (const upper of [true, false]) forms.push(percent(bytes, kept, plus, upper));
  }
  forms.push(JSON.stringify(value).slice(1, -1));
  const lines = value.split(/\r?\n/);
  if (lines.length > 1) {
    const whole = lines.slice(0, LINES_MAX).map((line) => line.trim());
    // The first and last lines of a PEM file are the same in all of them.
    forms.push(...whole.filter((line) => line.length >= LINE_MIN && !line.startsWith("-----")));
  }
  return [...new Set(forms)].filter((form) => form.length >= FORM_MIN);
}

interface Mask {
  label: string;
  value: string;
  forms: string[];
  /** When a one-time code stops being hidden. */
  until: number | null;
}

export class Masks {
  #masks: Mask[] = [];
  /** Every form, the longest first: one that holds another is replaced before it. */
  #forms: { text: string; label: string }[] = [];

  /** False, and nothing kept, when it is full. `validMs`: of a one-time code. */
  remember(label: string, value: string, validMs?: number): boolean {
    this.#expire();
    const until = validMs === undefined ? null : Date.now() + validMs + CODE_AFTER_MS;
    const known = this.#masks.find((mask) => mask.label === label && mask.value === value);
    if (known) {
      known.until = known.until === null || until === null ? null : Math.max(known.until, until);
      return true;
    }
    const alike = this.#masks.filter((mask) => (mask.until === null) === (until === null));
    if (alike.length >= (until === null ? MASKS_MAX : CODES_MAX)) return false;
    this.#masks.push({ label, value, forms: formsOf(value), until });
    this.#sort();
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

  hide(text: string): string {
    if (this.isEmpty) return text;
    let out = text;
    for (const { text: form, label } of this.#forms) if (out.includes(form)) out = out.replaceAll(form, () => label);
    return out;
  }

  /** The same in every string of what DevTools answered. */
  hideIn<T>(value: T): T {
    if (this.isEmpty) return value;
    const strings: string[] = [];
    walk(value, (text) => {
      strings.push(text);
      return text;
    });
    // A page has thousands of strings, and nearly always none of the forms.
    const all = strings.join("\0");
    if (!this.#forms.some(({ text }) => all.includes(text))) return value;
    return walk(value, (text) => this.hide(text)) as T;
  }

  /** Whether a text that went through `hide` had a value in it. */
  shows(text: string): boolean {
    return this.#masks.some(({ label }) => text.includes(label));
  }

  #expire(): void {
    const now = Date.now();
    if (!this.#masks.some(({ until }) => until !== null && until <= now)) return;
    this.#masks = this.#masks.filter(({ until }) => until === null || until > now);
    this.#sort();
  }

  #sort(): void {
    this.#forms = this.#masks
      .flatMap(({ forms, label }) => forms.map((text) => ({ text, label })))
      .sort((a, b) => b.text.length - a.text.length);
  }
}

function walk(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((one) => walk(one, change));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, walk(one, change)]));
}

/** The app's. */
export const appMasks = new Masks();
