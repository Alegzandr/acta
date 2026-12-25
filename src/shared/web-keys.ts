/**
 * The keys Acta keeps while a web page has the keyboard
 * (docs/design/interaction.md 6.1): out of the page, to another part of the
 * window. Every other key is the page's.
 */
import { canonical, chordsOf, type Press } from "../renderer/commands/keys.ts";
import { keymap } from "../renderer/commands/registry.ts";

const KEPT = [
  // Not Mod+K, which is claude.ai's own.
  ...["Mod+Shift+K", "Mod+Shift+H", "Mod+Shift+J", "Ctrl+`", "Mod+Shift+B"],
  ...["Mod+1", "Mod+2", "Mod+3", "Mod+4"],
  ...["Ctrl+Tab", "Ctrl+Shift+Tab", "F6", "Shift+F6", "Mod+Shift+Enter"],
  ...["Mod+=", "Mod+-", "Mod+0"],
];

/** The command that the press runs, or null when it is the page's. */
export function keptCommand(press: Press, mac: boolean): string | null {
  const kept = KEPT.map((chord) => canonical(chord, mac));
  const chord = chordsOf(press, mac).find((pressed) => kept.includes(pressed));
  return (chord && keymap(mac).get(chord)?.[0]?.id) ?? null;
}
