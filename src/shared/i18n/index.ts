/**
 * Every string Acta puts on screen, in English and French
 * (docs/design/catalogue.md 10.4, docs/design/copy.md 10). What the user and
 * Claude Code wrote is passed in as values and never translated.
 */
import type { Language } from "../preferences.ts";
import en from "./en.json";
import fr from "./fr.json";

export type Key = keyof typeof en;
type Message = string | { by?: string; one: string; other: string };
type Args = Record<string, string | number>;

const catalogues: Record<Language, Record<Key, Message>> = { en, fr: fr as Record<Key, Message> };

/** "1,000", or "1 000" with U+202F. */
export function number(language: Language, n: number): string {
  return String(n).replace(/\B(?=(\d{3})+$)/g, language === "fr" ? "\u202f" : ",");
}

/** French uses the singular for 0 and 1. */
const isOne = (language: Language, n: number) => (language === "fr" ? n <= 1 : n === 1);

/** A placeholder without a value stays as written, so a mistake shows. */
export function translate(language: Language, key: Key, args: Args = {}): string {
  const message = catalogues[language][key];
  let template: string;
  if (typeof message === "string") template = message;
  else {
    const n = args[message.by ?? "n"];
    // "ce sujet", "cet epic": French chooses by the word that follows.
    const one = typeof n === "number" ? isOne(language, n) : typeof n === "string" && !/^[aeiou]/i.test(n);
    template = one ? message.one : message.other;
  }
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = args[name];
    return value === undefined ? whole : typeof value === "number" ? number(language, value) : value;
  });
}

export type Translate = (key: Key, args?: Args) => string;
const translators = new Map<Language, Translate>();
/** Always the same function for a language: a text drawn with it is drawn again when it changes. */
export function translator(language: Language): Translate {
  let made = translators.get(language);
  if (!made) {
    made = (key, args) => translate(language, key, args);
    translators.set(language, made);
  }
  return made;
}
