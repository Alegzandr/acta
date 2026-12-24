import { lazy, type Ref, Suspense } from "react";
import type { Format } from "./editor/view.ts";
import "./editor/editor.css";

export type { Format };

export interface EditorHandle {
  /** The text to store. Bytes nobody edited are those that were given. */
  value(): string;
  /** Puts text in place of the selection, as one step to undo. */
  insert(text: string): void;
  run(format: Format | "paste" | "pastePlain"): void;
  focus(): void;
}

export interface EditorProps {
  /** What it opens on; later values are not followed. */
  initial: string;
  /** Its accessible name. */
  label: string;
  ref?: Ref<EditorHandle>;
  /** `document`: no box, the page is the editor and scrolls it. */
  role?: "lead" | "document";
  placeholder?: string;
  minLines?: number;
  autoFocus?: boolean;
  onChange?(): void;
  /** Mod+Enter. */
  onSave?(): void;
  /** Esc, with nothing of the editor's own to close. */
  onCancel?(): void;
  /** Files or an image pasted alone; without it they are left out. */
  onFiles?(files: File[]): void;
  onOpenPath?(path: string): void;
}

const Loaded = lazy(() => import("./editor/editor.tsx"));

/** Where Markdown is written: the block under the caret shows its source, the others read as elsewhere. */
export function Editor(props: EditorProps) {
  return (
    <Suspense fallback={<div className="ed ed-loading a-prose" data-role={props.role} />}>
      <Loaded {...props} />
    </Suspense>
  );
}

let last: EditorHandle | null = null;

/** The editor the palette's commands act on: the last one that had the focus and is still there. */
export const lastEditor = (): EditorHandle | null => last;

export function editorFocused(editor: EditorHandle): void {
  last = editor;
}

export function editorGone(editor: EditorHandle): void {
  if (last === editor) last = null;
}
