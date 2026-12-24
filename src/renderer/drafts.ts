/** The drafts of the page's editors, in the encrypted database. */
import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "./data.ts";
import { DraftBook, type DraftEditor, draftValue } from "./draft-book.ts";

/** For what must become a note: the project of each place, and how its draft reads as one. */
const notes = new Map<string, { projectId: number; asNote(draft: string): string }>();

const book = new DraftBook({
  read: async (key) => {
    const [place = "", field = ""] = key.split(".");
    const result = await call("drafts.of", { place });
    return "ok" in result ? (result.ok[field] ?? null) : null;
  },
  write: (key, value) => void call("drafts.set", { key, value }),
  rescue: (key, text) => {
    const note = notes.get(key);
    if (note) void call("drafts.toNote", { projectId: note.projectId, text: note.asNote(text) });
  },
});
window.addEventListener("beforeunload", () => book.flush());

export interface Draft {
  /** What the editor opens on; undefined until the draft was looked for. */
  initial: string | undefined;
  /** It opens on something not saved. */
  restored: boolean;
  typed(text: string): void;
  done(): void;
}

/** Keeps what is typed in place of `stored` under `key`. `asNote`: how a draft that is not a plain text reads. An editor is mounted once `initial` is there. */
export function useDraft(
  key: string,
  stored: string,
  projectId: number | null,
  asNote: (draft: string) => string = (draft) => draft,
): Draft {
  const editor = useRef<DraftEditor | null>(null);
  const [found, setFound] = useState<{ key: string; draft: string | null } | null>(null);
  const base = useRef(stored);
  if (projectId !== null) notes.set(key, { projectId, asNote });

  useEffect(() => {
    const own = book.open(key);
    editor.current = own;
    let gone = false;
    void own.read().then((draft) => {
      if (!gone) setFound({ key, draft });
    });
    return () => {
      gone = true;
      editor.current = null;
      own.close();
    };
  }, [key]);

  const typed = useCallback((text: string) => editor.current?.type(draftValue(text, base.current)), []);
  const done = useCallback(() => editor.current?.done(), []);
  const ready = found?.key === key;
  const draft = ready ? found.draft : null;
  return { initial: ready ? (draft ?? stored) : undefined, restored: draft !== null, typed, done };
}

/**
 * What a page had open and unsaved when it was last left, looked for once.
 * In a project, lost items become notes on the way.
 */
export function useLeftDrafts(place: string, projectId: number | null, open: (fields: string[]) => void): void {
  const opener = useRef(open);
  opener.current = open;
  useEffect(() => {
    let gone = false;
    void (async () => {
      if (projectId !== null) await call("drafts.settle", { place, projectId });
      const left = await call("drafts.of", { place });
      if (!gone && "ok" in left) opener.current(Object.keys(left.ok));
    })();
    return () => {
      gone = true;
    };
  }, [place, projectId]);
}
