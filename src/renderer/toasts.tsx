import { type Toast, Toasts } from "./design/index.ts";
import { store } from "./sessions.ts";

const SHOWN_MS = 6000;
const toasts = store<Toast[]>([]);
let last = 0;

/** One line about what just happened, gone by itself. */
export function toast(text: string, danger = false): void {
  const id = String(++last);
  const others = toasts.get().filter((other) => other.text !== text);
  toasts.set([...others, { id, text, danger }]);
  window.setTimeout(() => toasts.set(toasts.get().filter((other) => other.id !== id)), SHOWN_MS);
}

/** Mounted once, at the root of the window. */
export function ToastLayer() {
  const shown = toasts.use();
  return shown.length > 0 && <Toasts toasts={shown} onAction={() => {}} />;
}
