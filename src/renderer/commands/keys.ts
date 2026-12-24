/**
 * Keys as the commands write them: "Mod+Shift+K", where Mod is Ctrl, or Cmd on
 * macOS. Letters and zoom signs go by the character the layout types. Digits,
 * the backtick, the backslash and brackets go by their place on the keyboard,
 * since many layouts type something else there (docs/design/interaction.md 6.1).
 */
import type { Language } from "../../shared/preferences.ts";

export type Press = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"> & {
  getModifierState?(name: string): boolean;
};

const PLACES: Record<string, string> = {
  Backquote: "`",
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  NumpadAdd: "=",
  NumpadSubtract: "-",
};

const isLetter = (key: string) => key.length === 1 && key.toLowerCase() !== key.toUpperCase();

/** Ctrl and Mod are one key outside macOS. */
export const canonical = (chord: string, mac: boolean) => (mac ? chord : chord.replace("Ctrl+", "Mod+"));

/** What a press may be written as: by its place first, then by its character. */
export function chordsOf(e: Press, mac: boolean): string[] {
  // AltGr types a character, though Windows says Ctrl and Alt are held.
  if (e.getModifierState?.("AltGraph")) return [];
  const held = (shift: boolean) =>
    [
      (mac ? e.metaKey : e.ctrlKey) && "Mod+",
      mac && e.ctrlKey && "Ctrl+",
      !mac && e.metaKey && "Meta+",
      e.altKey && "Alt+",
      shift && "Shift+",
    ]
      .filter(Boolean)
      .join("");
  const place = PLACES[e.code] ?? /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
  const out = place ? [held(e.shiftKey) + place] : [];
  // Option types a character on macOS: the letter is known by its place.
  const letter = mac && e.altKey ? /^Key([A-Z])$/.exec(e.code)?.[1] : undefined;
  const key = letter ?? e.key;
  if (key === " ") out.push(`${held(e.shiftKey)}Space`);
  else if (key.length > 1) out.push(held(e.shiftKey) + key);
  else if (isLetter(key)) out.push(held(e.shiftKey) + key.toUpperCase());
  else {
    // Shift is often how the layout reaches the sign: "+" is on the key of "=".
    const sign = key === "+" ? "=" : mac && key === "_" ? "-" : key;
    out.push(held(e.shiftKey) + sign, held(false) + sign);
  }
  return [...new Set(out)];
}

const NAMES: Record<string, { mac: string; en: string; fr: string }> = {
  Mod: { mac: "⌘", en: "Ctrl", fr: "Ctrl" },
  Ctrl: { mac: "⌃", en: "Ctrl", fr: "Ctrl" },
  Alt: { mac: "⌥", en: "Alt", fr: "Alt" },
  Shift: { mac: "⇧", en: "Shift", fr: "Maj" },
  Space: { mac: "Space", en: "Space", fr: "Espace" },
  Enter: { mac: "↵", en: "Enter", fr: "Entrée" },
  Escape: { mac: "Esc", en: "Esc", fr: "Échap" },
  Delete: { mac: "⌫", en: "Delete", fr: "Suppr" },
  Backspace: { mac: "⌫", en: "Backspace", fr: "Retour" },
};
const SIGNS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  PageUp: "PgUp",
  PageDown: "PgDn",
};

export interface KeyLook {
  mac: boolean;
  language: Language;
}

/** As a hint shows it: "Ctrl Shift K", "⌘ ⇧ K". */
export function shownKeys(chord: string, { mac, language }: KeyLook): string {
  return chord
    .split("+")
    .map((key) => NAMES[key]?.[mac ? "mac" : language] ?? SIGNS[key] ?? key)
    .join(" ");
}
