/**
 * The drafts of the open editors. Two editors may show the same text (a page
 * and a list beside it): one writes over a draft only when it shows that very
 * draft, so what was typed in another is never lost.
 */
export interface Draft {
  text: string;
  /** The version it was typed over; null when it does not say. */
  base: string | null;
}

export interface DraftStore {
  /** Undefined when it could not be read. */
  read(key: string): Promise<Draft | null | undefined>;
  /** Whether it was written. */
  write(key: string, draft: Draft | null): Promise<boolean>;
  /** A text that no draft can keep: another editor holds its place. */
  rescue(key: string, text: string): void;
}

const DELAY_MS = 400;
const RETRY_MS = 3000;

interface Editor {
  /** What it holds while another editor's draft has the place. */
  apart: Draft | null;
  owns(): boolean;
  put(draft: Draft | null, now: boolean): void;
}

interface Kept {
  /** What the store holds, or will once the timer fires; undefined until read. */
  draft: Draft | null | undefined;
  /** It could not be read: there may be one, which nothing may write over. */
  unread: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** Writes under way: until they are known to be done, an editor opened again starts from here. */
  writing: number;
  editors: Set<Editor>;
}

export interface DraftEditor {
  /** The draft to open on, if there is one. */
  read(): Promise<Draft | null>;
  /** After each change; null when the text is what is stored. */
  type(draft: Draft | null): void;
  /**
   * Saved or given up: the draft it wrote or shows goes. `saved`: the text that was, when the editor may be gone
   * since: what was typed after it stays.
   */
  done(saved?: string): void;
  /** The editor goes away. What it holds and did not save stays kept. */
  close(): void;
}

const same = (a: Draft | null | undefined, b: Draft | null) => a?.text === b?.text && a?.base === b?.base;

export class DraftBook {
  readonly #store: DraftStore;
  readonly #kept = new Map<string, Kept>();

  constructor(store: DraftStore) {
    this.#store = store;
  }

  open(key: string): DraftEditor {
    const kept = this.#kept.get(key) ?? {
      draft: undefined,
      unread: false,
      timer: null,
      writing: 0,
      editors: new Set(),
    };
    this.#kept.set(key, kept);
    /** The draft it shows, or wrote last. */
    let shown: Draft | null = null;
    const editor: Editor = {
      apart: null,
      owns: () => !kept.unread && (kept.draft == null || kept.draft.text === shown?.text),
      put: (draft, now) => {
        shown = draft;
        if (same(kept.draft, draft) && kept.draft !== undefined && !(now && kept.timer)) return;
        kept.draft = draft;
        if (kept.timer) clearTimeout(kept.timer);
        kept.timer = null;
        if (now) void this.#write(key, kept);
        else kept.timer = setTimeout(() => this.#flush(key, kept), DELAY_MS);
      },
    };
    kept.editors.add(editor);
    return {
      read: async () => {
        if (kept.draft === undefined) {
          const stored = await this.#store.read(key);
          kept.unread = stored === undefined && kept.draft === undefined;
          // Typed meanwhile: that is newer.
          if (kept.draft === undefined) kept.draft = stored;
        }
        shown = kept.draft ?? null;
        return shown;
      },
      type: (draft) => {
        if (!kept.editors.has(editor)) return;
        if (editor.owns()) {
          editor.apart = null;
          editor.put(draft, draft === null);
        } else editor.apart = draft;
      },
      done: (saved) => {
        if (!kept.editors.has(editor)) return void this.#drop(key, saved ?? shown?.text);
        editor.apart = null;
        if (editor.owns()) editor.put(null, true);
      },
      close: () => {
        if (!kept.editors.has(editor)) return;
        this.#settle(key, editor);
        this.#flush(key, kept);
        kept.editors.delete(editor);
        this.#forget(key, kept);
      },
    };
  }

  /** The draft of an editor that is gone, once its text was saved, unless another took its place. */
  async #drop(key: string, saved: string | undefined): Promise<void> {
    if (saved === undefined) return;
    const editor = this.open(key);
    if ((await editor.read())?.text === saved) editor.done();
    editor.close();
  }

  /** What an editor holds beside the draft of another takes its place if it is free, else is rescued. */
  #settle(key: string, editor: Editor): void {
    const { apart } = editor;
    editor.apart = null;
    if (!apart?.text.trim()) return;
    if (editor.owns()) editor.put(apart, true);
    else this.#store.rescue(key, apart.text);
  }

  #flush(key: string, kept: Kept): void {
    if (!kept.timer) return;
    clearTimeout(kept.timer);
    kept.timer = null;
    void this.#write(key, kept);
  }

  async #write(key: string, kept: Kept): Promise<void> {
    const draft = kept.draft ?? null;
    kept.writing++;
    const written = await this.#store.write(key, draft);
    kept.writing--;
    // Tried again, unless something newer is on its way.
    if (!written && kept.draft === draft && !kept.timer) {
      kept.timer = setTimeout(() => this.#flush(key, kept), RETRY_MS);
    }
    this.#forget(key, kept);
  }

  #forget(key: string, kept: Kept): void {
    if (kept.editors.size === 0 && !kept.timer && kept.writing === 0 && this.#kept.get(key) === kept)
      this.#kept.delete(key);
  }

  /** The window closes. */
  flush(): void {
    for (const [key, kept] of this.#kept) {
      for (const editor of kept.editors) this.#settle(key, editor);
      this.#flush(key, kept);
    }
  }
}

/** Trailing blanks are not an edit: they are not stored either. */
export const draftValue = (text: string, base: string): Draft | null =>
  text.trimEnd() === base.trimEnd() ? null : { text, base };
