/** The keys of a command as a tooltip, a menu or the palette shows them. */
import { useApp } from "../context.ts";
import { shownKeys } from "./keys.ts";
import { commandOf, keysOf } from "./registry.ts";

/** By the command's id; "" when it has none. */
export function useKeys(): (id: string) => string {
  const { info, preferences } = useApp();
  const mac = info.platform === "darwin";
  return (id) => {
    const command = commandOf(id);
    const chord = command && keysOf(command, mac, info.platform === "linux")[0];
    return chord ? shownKeys(chord, { mac, language: preferences.language }) : "";
  };
}

/** One chord in words: "Ctrl Enter". */
export function useKeyNames(): (chord: string) => string {
  const { info, preferences } = useApp();
  return (chord) => shownKeys(chord, { mac: info.platform === "darwin", language: preferences.language });
}
