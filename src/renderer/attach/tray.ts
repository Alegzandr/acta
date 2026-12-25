/**
 * The files an editor is adding. Each one is stored as soon as it arrives and
 * gets its record once the text it goes with is saved, so that saving never
 * waits. What is never saved goes by itself after an hour.
 */
import type { Attachment, AttachOwner, FileKind, RecordRef } from "../../core/model.ts";
import type { Staged } from "../../core/store/attachments.ts";
import type { Result } from "../../shared/ipc.ts";
import type { Change } from "../undo.ts";

export const FILES_MAX = 20;
export const FILE_BYTES_MAX = 25 * 1024 * 1024;
const LARGE_BYTES = 10 * 1024 * 1024;

export interface DraftFile {
  key: number;
  name: string;
  /** The paste, drop or choice it came with: one step to undo. */
  group: number;
  size: number;
  /** Null until it is stored, unless its name says that it is an image. */
  kind: FileKind | null;
  source: Blob;
  staged: Staged | null;
}

export type Refusal =
  | { why: "too_large"; name: string; size: number }
  | { why: "too_many" }
  | { why: "unreadable"; name: string }
  /** The record is gone. */
  | { why: "gone" };

/** What the tray asks of the store. */
export interface TrayStore {
  stage(bytes: Uint8Array): Promise<Result<Staged>>;
  attach(owner: AttachOwner, name: string, hash: string): Promise<Result<Attachment>>;
  pushUndo(change: Change): void;
}

export interface Shown {
  files: readonly DraftFile[];
  refusals: readonly Refusal[];
  /** A large file was added: said once, for as long as the editor is open. */
  notice: boolean;
}

export class Tray {
  readonly #store: TrayStore;
  readonly #listeners = new Set<() => void>();
  readonly #stored = new Map<number, Promise<unknown>>();
  #last: Promise<unknown> = Promise.resolve();
  #next = 1;
  /** Files the record has already: they count. */
  held = 0;
  /** Files that did not follow their saved text: its editor may be closed by then. */
  onLost: (refusals: readonly Refusal[]) => void = () => {};
  shown: Shown = { files: [], refusals: [], notice: false };

  constructor(store: TrayStore) {
    this.#store = store;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  #show(patch: Partial<Shown>): void {
    this.shown = { ...this.shown, ...patch };
    for (const listener of this.#listeners) listener();
  }

  get empty(): boolean {
    return this.shown.files.length === 0;
  }

  /** Contents stored and not used yet. */
  get hashes(): string[] {
    return this.shown.files.flatMap(({ staged }) => (staged ? [staged.hash] : []));
  }

  add(sources: readonly { name: string; source: Blob }[]): void {
    if (sources.length === 0) return;
    const group = this.#next++;
    const files = [...this.shown.files];
    const refusals: Refusal[] = [];
    let { notice } = this.shown;
    for (const { name, source } of sources) {
      const { size } = source;
      if (this.held + files.length >= FILES_MAX) {
        refusals.push({ why: "too_many" });
        break;
      }
      if (size > FILE_BYTES_MAX) {
        refusals.push({ why: "too_large", name, size });
        continue;
      }
      notice ||= size > LARGE_BYTES;
      const kind = /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(name) ? "image" : null;
      const file: DraftFile = { key: this.#next++, name, group, size, kind, source, staged: null };
      files.push(file);
      // One after the other: a drop of large files is never whole in memory.
      this.#last = this.#last.then(() => this.#stage(file));
      this.#stored.set(file.key, this.#last);
    }
    this.#show({ files, refusals, notice });
  }

  async #stage(file: DraftFile): Promise<void> {
    if (!this.#stored.has(file.key)) return;
    // A folder, or a file that moved, cannot be read.
    const bytes = await file.source.arrayBuffer().catch(() => null);
    const result = bytes && (await this.#store.stage(new Uint8Array(bytes)));
    if (result && "ok" in result) {
      file.staged = result.ok;
      file.kind = result.ok.kind;
      this.#show({ files: [...this.shown.files] });
    } else if (this.shown.files.includes(file)) {
      this.#show({
        files: this.shown.files.filter((one) => one !== file),
        refusals: [...this.shown.refusals, { why: "unreadable", name: file.name }],
      });
    }
  }

  remove(key: number): void {
    this.#stored.delete(key);
    this.#show({ files: this.shown.files.filter((file) => file.key !== key) });
  }

  /** The editor was closed without saving. */
  discard(): void {
    this.#stored.clear();
    this.#show({ files: [], refusals: [], notice: false });
  }

  /**
   * The text was saved as `owner`: its files follow as they are stored, each group in one step to undo.
   * What was said of them goes with the editor; on a record `atRest`, nothing else says why one was refused.
   */
  async commit(owner: AttachOwner, { atRest = false } = {}): Promise<void> {
    if (!atRest) this.#show({ refusals: [], notice: false });
    const { files } = this.shown;
    if (files.length === 0) return;
    const stored = files.map(({ key }) => this.#stored.get(key));
    this.#show({ files: [] });
    await Promise.all(stored);
    for (const file of files) this.#stored.delete(file.key);
    const lost = new Map<string, Refusal>();
    for (const group of new Set(files.map((file) => file.group))) {
      const attached: Attachment[] = [];
      for (const file of files.filter((file) => file.group === group)) {
        if (!file.staged) {
          lost.set(`${file.key}`, { why: "unreadable", name: file.name });
          continue;
        }
        const result = await this.#attach(owner, file, file.staged.hash);
        if ("ok" in result) attached.push(result.ok);
        else {
          const why = result.error.code === "too_many_files" ? "too_many" : "gone";
          lost.set(why, { why });
        }
      }
      const [first] = attached;
      if (first) this.#store.pushUndo(filesAdded(first.projectId, attached));
    }
    if (lost.size > 0) this.onLost([...lost.values()]);
  }

  /** A content that waited too long was swept from the store: it is stored again. */
  async #attach(owner: AttachOwner, { name, source }: DraftFile, hash: string): Promise<Result<Attachment>> {
    const result = await this.#store.attach(owner, name, hash);
    if ("ok" in result || result.error.code !== "file_gone") return result;
    const bytes = await source.arrayBuffer().catch(() => null);
    const again = bytes && (await this.#store.stage(new Uint8Array(bytes)));
    return again && "ok" in again ? this.#store.attach(owner, name, again.ok.hash) : result;
  }
}

const step = (name: "trash.delete" | "trash.restore", files: readonly Attachment[]) => ({
  expect: [],
  calls: files.map(({ id }) => ({ name, args: { kind: "attachment", id } satisfies RecordRef })),
});

export const filesAdded = (projectId: number, files: readonly Attachment[]): Change => ({
  projectId,
  undo: step("trash.delete", files),
  redo: step("trash.restore", files),
});
