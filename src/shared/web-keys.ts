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

/** To another web page of the same view: no command of the palette's, as they need the view that has the keyboard. */
export const NEXT_INSTANCE = "instance.next";
export const PREVIOUS_INSTANCE = "instance.previous";

/** The command that the press runs, or null when it is the page's. */
export function keptCommand(press: Press, mac: boolean): string | null {
  if (press.ctrlKey && !press.shiftKey && !press.altKey && !press.metaKey) {
    if (press.key === "PageDown") return NEXT_INSTANCE;
    if (press.key === "PageUp") return PREVIOUS_INSTANCE;
  }
  const kept = KEPT.map((chord) => canonical(chord, mac));
  const chord = chordsOf(press, mac).find((pressed) => kept.includes(pressed));
  return (chord && keymap(mac).get(chord)?.[0]?.id) ?? null;
}
