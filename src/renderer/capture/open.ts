/** Quick capture, opened from anywhere: the keys, the sidebar, a question just answered. */
import { store } from "../sessions.ts";

export interface Capture {
  /** The question the note answers, and its project. */
  answers?: { questionId: number; projectId: number };
}

export const capture = store<Capture | null>(null);

export function openCapture(with_: Capture = {}): void {
  // One at a time: the note being written stays.
  if (!capture.get()) capture.set(with_);
}
export const closeCapture = () => capture.set(null);
