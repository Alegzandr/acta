/** The drafts of the page's editors, in the encrypted database. */
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "./context.ts";
import { call } from "./data.ts";
import { DraftBook, type DraftEditor, draftValue, type Draft as Kept } from "./draft-book.ts";

/** The project each place belongs to, for what must become a note. */
const projects = new Map<string, number>();

/** Says that what is typed is not kept, once until it is again. */
let warn: () => void = () => {};
let warned = false;
function kept(ok: boolean): void {
  if (!ok && !warned) warn();
  warned = !ok;
}

const book = new DraftBook({
  read: async (key) => {
    const result = await call("drafts.one", { key });
    kept("ok" in result);
    return "ok" in result ? result.ok : undefined;
  },
  write: async (key, draft) => {
    const result = await call("drafts.set", { key, value: draft?.text ?? null, base: draft?.base ?? null });
    kept("ok" in result);
    // Its page was deleted for good: trying again changes nothing.
    return "ok" in result || result.error.code === "not_found";
  },
  rescue: (key, text) => {
    void call("drafts.toNote", { projectId: projects.get(key) ?? null, text }).then((result) => kept("ok" in result));
  },
});
window.addEventListener("beforeunload", () => book.flush());

export interface Draft {
  /** What the editor opens on; undefined until the draft was looked for. */
  initial: string | undefined;
  /** It opens on something not saved. */
  restored: boolean;
  /** The version it replaces: what was stored when it was first typed, maybe days ago. */
  base: string;
  /** The human chose to write over a newer one. */
  rebase(base: string, text: string): void;
  typed(text: string): void;
  /** Words that come once the editor is gone: they are kept where it kept its own. */
  late(text: string): void;
  done(): void;
}

/** Keeps what is typed in place of `stored` under `key`. An editor is mounted once `initial` is there. */
export function useDraft(key: string, stored: string, projectId: number | null): Draft {
  const { t, toast } = useApp();
  warn = () => toast(t("error.save"), "error");
  const editor = useRef<DraftEditor | null>(null);
  const [found, setFound] = useState<{ key: string; draft: Kept | null } | null>(null);
  const [base, setBase] = useState(stored);
  const over = useRef(base);
  over.current = base;
  if (projectId !== null) projects.set(key, projectId);

  useEffect(() => {
    const own = book.open(key);
    editor.current = own;
    let gone = false;
    void own.read().then((draft) => {
      if (gone) return;
      if (draft && draft.base !== null) setBase(draft.base);
      setFound({ key, draft });
    });
    return () => {
      gone = true;
      editor.current = null;
      own.close();
    };
  }, [key]);

  const typed = useCallback((text: string) => editor.current?.type(draftValue(text, over.current)), []);
  const rebase = useCallback((next: string, text: string) => {
    over.current = next;
    setBase(next);
    editor.current?.type(draftValue(text, next));
  }, []);
  const late = useCallback(
    (text: string) => {
      const own = book.open(key);
      void own.read().then(() => {
        own.type(draftValue(text, over.current));
        own.close();
      });
    },
    [key],
  );
  const done = useCallback(() => editor.current?.done(), []);
  const ready = found?.key === key;
  const draft = ready ? found.draft : null;
  const initial = ready ? (draft?.text ?? stored) : undefined;
  return { initial, restored: draft !== null, base, rebase, typed, late, done };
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
