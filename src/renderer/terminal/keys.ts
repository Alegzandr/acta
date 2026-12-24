/**
 * Which keys stay Acta's while the terminal has the focus
 * (docs/design/interaction.md 6.1). Every other key is Claude Code's.
 */
export type Command = "copy" | "paste" | "larger" | "smaller";

type Press = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">;

/** Handled by the terminal itself. Where AltGr with the key types a character, the character wins. */
export function terminalCommand(e: Press, mac: boolean): Command | null {
  const key = e.key.toLowerCase();
  if (mac) {
    if (!e.metaKey || e.ctrlKey || e.altKey) return null;
    if (!e.shiftKey) return key === "c" ? "copy" : key === "v" ? "paste" : null;
    return "=+".includes(key) ? "larger" : "-_".includes(key) ? "smaller" : null;
  }
  if (!e.ctrlKey || e.metaKey) return null;
  if (e.shiftKey && !e.altKey) return key === "c" ? "copy" : key === "v" ? "paste" : null;
  if (e.altKey && !e.shiftKey) return key === "=" ? "larger" : key === "-" ? "smaller" : null;
  return null;
}

/** Left to the window: views, tabs, areas, the palette, zoom. */
export function keptByApp(e: Press, mac: boolean): boolean {
  const key = e.key.toLowerCase();
  const { ctrlKey: ctrl, altKey: alt, shiftKey: shift, metaKey: meta } = e;
  if (key === "f6" && !ctrl && !alt && !meta) return true;
  if (ctrl && !alt && !meta) {
    if (key === "tab" || e.code === "Backquote") return true;
    if (!shift && (key === "pageup" || key === "pagedown")) return true;
  }
  if (isFreeKey(e, mac)) return true;
  // Undo reaches Claude Code, as Ctrl+Z does elsewhere.
  if (mac) return meta && !ctrl && !alt && key !== "z";
  if (!ctrl || alt || meta) return false;
  // Zoom. Ctrl+- stays Claude Code's undo.
  if (key === "=" || key === "+") return true;
  if (shift) return ["k", "j", "h", "b", "e", "g", "enter"].includes(key);
  return /^Digit[0-4]$/.test(e.code);
}

/** Claude Code (no project). Option types a character on macOS: the key is known by its place. */
export const isFreeKey = (e: Press, mac: boolean) =>
  e.altKey &&
  !e.shiftKey &&
  (mac ? e.metaKey && !e.ctrlKey && e.code === "KeyJ" : e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "j");
