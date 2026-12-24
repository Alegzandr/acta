/**
 * The drafts of the open editors. Two editors may show the same text (a page
 * and a list beside it): one writes over a draft only when it shows that very
 * draft, so what was typed in another is never lost.
 */
export interface DraftStore {
  read(key: string): Promise<string | null>;
  write(key: string, value: string | null): void;
  /** A text that no draft can keep: another editor holds its place. */
  rescue(key: string, text: string): void;
}

const DELAY_MS = 400;

interface Kept {
  /** What the store holds, or will once the timer fires; undefined until read. */
  value: string | null | undefined;
  timer: ReturnType<typeof setTimeout> | null;
  editors: number;
}

export interface DraftEditor {
  /** The draft to open on, if there is one. */
  read(): Promise<string | null>;
  /** After each change; null when the text is what is stored. */
  type(text: string | null): void;
  /** Saved or given up: the draft it wrote or shows goes. */
  done(): void;
  /** The editor goes away. What it holds and did not save stays kept. */
  close(): void;
}

export class DraftBook {
  readonly #store: DraftStore;
  readonly #kept = new Map<string, Kept>();

  constructor(store: DraftStore) {
    this.#store = store;
  }

  open(key: string): DraftEditor {
    const kept = this.#kept.get(key) ?? { value: undefined, timer: null, editors: 0 };
    this.#kept.set(key, kept);
    kept.editors++;
    /** The draft it shows, or wrote last. */
    let shown: string | null = null;
    /** What it holds while another editor's draft has the place. */
    let apart: string | null = null;
    let open = true;
    const owns = () => kept.value == null || kept.value === shown;
    const put = (value: string | null, now: boolean) => {
      shown = value;
      if (kept.value === value && !(now && kept.timer)) return;
      kept.value = value;
      if (kept.timer) clearTimeout(kept.timer);
      kept.timer = null;
      if (now) this.#store.write(key, value);
      else kept.timer = setTimeout(() => this.#flush(key, kept), DELAY_MS);
    };
    return {
      read: async () => {
        if (kept.value === undefined) {
          const stored = await this.#store.read(key);
          // Typed meanwhile: that is newer.
          if (kept.value === undefined) kept.value = stored;
        }
        shown = kept.value;
        return shown;
      },
      type: (text) => {
        if (!open) return;
        if (owns()) {
          apart = null;
          put(text, text === null);
        } else apart = text;
      },
      done: () => {
        apart = null;
        if (owns()) put(null, true);
      },
      close: () => {
        if (!open) return;
        open = false;
        if (apart?.trim()) {
          if (owns()) put(apart, true);
          else this.#store.rescue(key, apart);
        }
        this.#flush(key, kept);
        kept.editors--;
        if (kept.editors === 0) this.#kept.delete(key);
      },
    };
  }

  #flush(key: string, kept: Kept): void {
    if (!kept.timer) return;
    clearTimeout(kept.timer);
    kept.timer = null;
    this.#store.write(key, kept.value ?? null);
  }

  /** The window closes. */
  flush(): void {
    for (const [key, kept] of this.#kept) this.#flush(key, kept);
  }
}

/** Trailing blanks are not an edit: they are not stored either. */
export const draftValue = (typed: string, stored: string): string | null =>
  typed.trimEnd() === stored.trimEnd() ? null : typed;
