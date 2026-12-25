/**
 * Every string Acta puts on screen, in English and French
 * (docs/design/catalogue.md 10.4, docs/design/copy.md 10). What the user and
 * the agents wrote is passed in as values and never translated.
 */
import type { Language } from "../preferences.ts";
import { ABOUT, type Provider } from "../providers.ts";
import en from "./en.json";
import fr from "./fr.json";

/** `key.several` replaces `key` when several agents are on: it is never asked for by name. */
export type Key = Exclude<keyof typeof en, `${string}.several`>;
type Message = string | { by?: string; one: string; other: string };
type Args = Record<string, string | number>;

const catalogues: Record<Language, Record<string, Message>> = { en, fr };

const ANY: Record<Language, Args> = {
  en: { agent: "the agent", Agent: "The agent", short: "the agent" },
  fr: { agent: "l’agent", Agent: "L’agent", short: "l’agent" },
};
/** What a text about one agent is given: its name. */
export const named = (agent: Provider) => {
  const { name, short, who, site } = ABOUT[agent];
  return { agent: name, Agent: name, short, who, site };
};
/** `{agent}` in a text about whichever is on: its name when there is one, `{Agent}` at the start of a sentence. */
const someAgent = (language: Language, on: readonly Provider[]): Args =>
  on.length === 1 && on[0] ? named(on[0]) : ANY[language];

/** "1,000", or "1 000" with U+202F. */
export function number(language: Language, n: number): string {
  return String(n).replace(/\B(?=(\d{3})+$)/g, language === "fr" ? "\u202f" : ",");
}

/** French uses the singular for 0 and 1. */
const isOne = (language: Language, n: number) => (language === "fr" ? n <= 1 : n === 1);

/** Whom the texts are for: the agents that are on (`Preferences.providers`). The language is enough where none is named. */
export interface Reader {
  language: Language;
  providers: readonly Provider[];
}

/** A placeholder without a value stays as written, so a mistake shows. */
export function translate(reader: Language | Reader, key: Key, given: Args = {}): string {
  const { language, providers }: Reader =
    typeof reader === "string" ? { language: reader, providers: ["claude"] } : reader;
  const messages = catalogues[language];
  // A text that is given the agent's name is about that one.
  const several = providers.length > 1 && given.agent === undefined ? messages[`${key}.several`] : undefined;
  const message = several ?? (messages[key] as Message);
  const args = { ...someAgent(language, providers), ...given };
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
const translators = new Map<string, Translate>();
/** Always the same function for a reader: a text drawn with it is drawn again when it changes. */
export function translator(language: Language, providers: readonly Provider[] = ["claude"]): Translate {
  const reader = `${language} ${providers.join()}`;
  let made = translators.get(reader);
  if (!made) {
    made = (key, args) => translate({ language, providers }, key, args);
    translators.set(reader, made);
  }
  return made;
}
