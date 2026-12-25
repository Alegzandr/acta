/** The command palette, opened from anywhere: the keys, the command field, a page. */
import { store } from "../store.ts";
import type { Scope } from "./model.ts";

interface Palette {
  scope: Scope | null;
  /** What had the focus: the commands offered are those that apply there. */
  from: Element | null;
}
export const palette = store<Palette | null>(null);

export function openPalette(scope: Scope | null = null): void {
  palette.set({ scope, from: document.activeElement });
}
export const closePalette = () => palette.set(null);
