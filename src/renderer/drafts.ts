/** The drafts of the page's editors, in the encrypted database. */
import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "./data.ts";
import { DraftBook, type DraftEditor, draftValue } from "./draft-book.ts";

/** The project each place belongs to, for what must become a note. */
const projects = new Map<string, number>();

const book = new DraftBook({
  read: async (key) => {
    const [place = "", field = ""] = key.split(".");
    const result = await call("drafts.of", { place });
    return "ok" in result ? (result.ok[field] ?? null) : null;
  },
  write: (key, value) => void call("drafts.set", { key, value }),
  rescue: (key, text) => {
    const projectId = projects.get(key);
    if (projectId !== undefined) void call("drafts.toNote", { projectId, text });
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

/** Keeps what is typed in place of `stored` under `key`. An editor is mounted once `initial` is there. */
export function useDraft(key: string, stored: string, projectId: number | null): Draft {
  const editor = useRef<DraftEditor | null>(null);
  const [found, setFound] = useState<{ key: string; draft: string | null } | null>(null);
  const base = useRef(stored);
  if (projectId !== null) projects.set(key, projectId);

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

/** What a page had open and unsaved when it was last left, looked for once. Lost items become notes on the way. */
export function useLeftDrafts(place: string, projectId: number | undefined, open: (fields: string[]) => void): void {
  const opener = useRef(open);
  opener.current = open;
  useEffect(() => {
    if (projectId === undefined) return;
    let gone = false;
    void (async () => {
      await call("drafts.settle", { place, projectId });
      const left = await call("drafts.of", { place });
      if (!gone && "ok" in left) opener.current(Object.keys(left.ok));
    })();
    return () => {
      gone = true;
    };
  }, [place, projectId]);
}
