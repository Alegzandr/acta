/** What the page asks of attached files outside Acta: opened in another app, saved as files. */
import path from "node:path";
import { app, type BrowserWindow, dialog, shell } from "electron";
import { toWire, type WireError } from "../core/error.ts";
import { type FromFile, readDocument } from "../core/files/document.ts";
import { attachment, content } from "../core/store/attachments.ts";
import { entry } from "../core/store/kb.ts";
import type { Store } from "../core/store/store.ts";
import type { CopyEvent, OpenCopyState, Savable, SaveOutcome } from "../shared/files.ts";
import { translate } from "../shared/i18n/index.ts";
import type { Result } from "../shared/ipc.ts";
import type { Language } from "../shared/preferences.ts";
import { safeFileName } from "./copy-name.ts";
import { holders } from "./holders.ts";
import type { Register } from "./ipc.ts";
import { errorKind, log } from "./log.ts";
import { OpenCopies } from "./open-copies.ts";
import { documentFileName, documentFileText, writeReplacing } from "./save-as.ts";

const POLL_MS = 1_000;

interface Options {
  window: BrowserWindow;
  store: Store;
  language: () => Language;
  /** `<data dir>/open`. */
  root: string;
  copiesChanged: (copies: OpenCopyState[]) => void;
  event: (event: CopyEvent) => void;
  dataChanged: () => void;
}

export class FileDesk {
  readonly #options: Options;
  readonly #copies: OpenCopies;
  readonly #targets: { what: Savable; file: string }[] = [];
  #saveDir: string | null = null;
  #looking = false;
  #closed = false;

  constructor(options: Options) {
    this.#options = options;
    this.#copies = new OpenCopies({ store: options.store, root: options.root, language: options.language, holders });
    try {
      const { saved, removed, kept } = this.#copies.recover();
      if (saved + removed + kept > 0) {
        log(`files: copies left by the last run: ${saved} saved back, ${removed} removed, ${kept} kept`);
      }
    } catch (error) {
      log(`files: copies of the last run not looked at: ${errorKind(error)}`);
    }
    void this.#look();
  }

  get copies(): OpenCopyState[] {
    return this.#copies.list;
  }

  /** The file as it is, or as it was in one of its versions. */
  async open(id: number, versionId: number | null): Promise<Result<boolean>> {
    const late = this.#copies.waiting;
    try {
      let file: string;
      try {
        file = this.#copies.open(id, versionId);
      } finally {
        if (late) this.#options.dataChanged();
        this.#told();
      }
      void this.#look();
      return { ok: (await shell.openPath(file)) === "" };
    } catch (error) {
      const wire = toWire(error);
      if (wire.code === "internal") log(`files: open copy failed: ${errorKind(error)}`);
      return { error: wire };
    }
  }

  /** Every second, while there are copies. */
  async #look(): Promise<void> {
    if (this.#looking) return;
    this.#looking = true;
    while (!this.#closed && (this.#copies.waiting || this.#copies.list.length > 0)) {
      await new Promise((done) => setTimeout(done, POLL_MS));
      if (this.#closed) break;
      const before = JSON.stringify(this.copies);
      const late = this.#copies.waiting;
      const events = await this.#copies.poll();
      if (late) this.#options.dataChanged();
      if (events.length === 0 && JSON.stringify(this.copies) === before) continue;
      if (events.some(({ kind }) => kind === "saved")) this.#options.dataChanged();
      this.#told();
      for (const event of events) this.#options.event(event);
    }
    this.#looking = false;
  }

  #told(): void {
    this.#options.copiesChanged(this.copies);
  }

  async done(key: number): Promise<"done" | "busy" | WireError> {
    const finished = await this.#copies.finish(key);
    this.#told();
    if (!finished.done) return finished.refused ?? "busy";
    if (finished.saved) this.#options.dataChanged();
    return "done";
  }

  discard(key: number): void {
    this.#copies.discard(key);
    this.#told();
  }

  showCopy(key: number): void {
    const file = this.#copies.file(key);
    if (file) shell.showItemInFolder(file);
  }

  /** As Acta quits, before the database closes. */
  async close(): Promise<void> {
    this.#closed = true;
    if (this.#copies.list.length === 0) return;
    const { saved, kept } = await this.#copies.finishAll();
    log(`files: copies at quit: ${saved} saved back, ${kept} left for the next start`);
  }

  async saveAs(what: Savable): Promise<SaveOutcome | null> {
    const { store, window } = this.#options;
    const name =
      what.kind === "attachment"
        ? safeFileName(attachment(store, what.id).name)
        : documentFileName(entry(store, what.id).title);
    const { filePath } = await dialog.showSaveDialog(window, {
      defaultPath: path.join(this.#saveDir ?? app.getPath(what.kind === "attachment" ? "downloads" : "home"), name),
    });
    if (!filePath) return null;
    this.#saveDir = path.dirname(filePath);
    return this.#write(this.#targets.push({ what, file: filePath }) - 1);
  }

  async saveAgain(target: number): Promise<SaveOutcome | null> {
    return this.#targets[target] ? this.#write(target) : null;
  }

  async #write(target: number): Promise<SaveOutcome> {
    const { what, file } = this.#targets[target] as { what: Savable; file: string };
    const name = path.basename(file);
    try {
      let written: Uint8Array | string;
      if (what.kind === "attachment") written = content(this.#options.store, { id: what.id });
      else {
        const { title, body } = entry(this.#options.store, what.id);
        written = documentFileText(title, body);
      }
      await writeReplacing(file, [written]);
      return { saved: true, target, name, folder: path.dirname(file) };
    } catch (error) {
      // The log says what kind of failure, never the path.
      log(`files: save as failed: ${errorKind(error)}`);
      return { saved: false, target, name, reason: errorKind(error) };
    }
  }

  async readDocument(): Promise<FromFile | null> {
    const { window, language } = this.#options;
    const { filePaths } = await dialog.showOpenDialog(window, {
      title: translate(language(), "cmd.kb_from_file").replace("…", ""),
      properties: ["openFile"],
      filters: [
        { name: translate(language(), "kb.file_kinds"), extensions: ["md", "markdown", "txt"] },
        { name: translate(language(), "kb.file_any"), extensions: ["*"] },
      ],
    });
    return filePaths[0] ? readDocument(filePaths[0]) : null;
  }

  showSaved(target: number): void {
    const file = this.#targets[target]?.file;
    if (file) shell.showItemInFolder(file);
  }
}

/** What opens a window of the system's needs the user's own key or click. */
export function handleFiles(desk: FileDesk, handle: Register, asked: () => boolean): void {
  const id = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
  const savable = (value: unknown): Savable | null => {
    const { kind, id: record } = (value ?? {}) as Partial<Savable>;
    return (kind === "attachment" || kind === "knowledge") && id(record) ? { kind, id: record } : null;
  };
  handle("files.copies", () => desk.copies);
  handle("files.open", (file, version) =>
    id(file) && (version === null || id(version)) && asked() ? desk.open(file, version) : { ok: true },
  );
  handle("files.done", (key) => (id(key) ? desk.done(key) : "done"));
  handle("files.discard", (key) => id(key) && desk.discard(key));
  handle("files.showCopy", (key) => id(key) && asked() && desk.showCopy(key));
  handle("files.saveAs", (what) => {
    const valid = savable(what);
    return valid && asked() ? desk.saveAs(valid) : null;
  });
  handle("files.saveAgain", (target) => (id(target) && asked() ? desk.saveAgain(target) : null));
  handle("files.readDocument", () => (asked() ? desk.readDocument() : null));
  handle("files.showSaved", (target) => id(target) && asked() && desk.showSaved(target));
}
