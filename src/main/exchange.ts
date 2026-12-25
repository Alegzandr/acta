/**
 * The user's own ways out of and into Acta: backups, handovers, imports,
 * snapshots, reset, and what is left when the database does not open. The
 * content of a file stays in the thread that reads it: the page gets counts,
 * titles and changes.
 */
import fs from "node:fs";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { app, type BrowserWindow, dialog, shell } from "electron";
import { isApiName, isCommand } from "../core/api.ts";
import { DB_FILE, type OpenConfig } from "../core/db.ts";
import { ActaError, invalid, toWire } from "../core/error.ts";
import { BACKUP_EXTENSION, checkBackupFile, recordExport } from "../core/exchange/backup.ts";
import type { XVaultKey } from "../core/exchange/format.ts";
import type { Handover } from "../core/exchange/handover.ts";
import type { ImportInto } from "../core/exchange/place.ts";
import type { TrashRef } from "../core/model.ts";
import { isUnreadable, readableSnapshot, startEmpty, startFromSnapshot } from "../core/recover.ts";
import { eraseHere, type ResetOptions, requestReset } from "../core/reset.ts";
import { refreshLinkIndex } from "../core/store/folders.ts";
import type { Erased } from "../core/store/maintenance.ts";
import { project } from "../core/store/records.ts";
import type { Store } from "../core/store/store.ts";
import { KINDS } from "../core/store/trash-rows.ts";
import type { BackupKey } from "../core/vault/backup.ts";
import { MODELS_DIR } from "../core/voice/models.ts";
import { backupName, handoverName } from "../shared/backup-name.ts";
import { type ClientDoc, DOC_FORMATS, type DocFormat, isClientDoc } from "../shared/client-doc.ts";
import type { ExchangeBridge, Imported, Lost, Notice, OpenedBackup, Preview, SavedFile } from "../shared/exchange.ts";
import type { Result } from "../shared/ipc.ts";
import { clientDocx } from "./client-doc/docx.ts";
import { clientPdf } from "./client-doc/pdf.ts";
import { type ExchangeWork, type Merged, NOTICE_KEY, type Saving } from "./exchange-work.ts";
import type { Register } from "./ipc.ts";
import { errorKind, log } from "./log.ts";
import { fileNameOf, writeReplacing } from "./save-as.ts";
import type { VaultSession } from "./vault/session.ts";

/** How long quitting waits for a thread that writes nothing: it may be held by a drive that does not answer. */
const STOP_MS = 2_000;

interface Desk {
  window: BrowserWindow;
  dataChanged(what?: { folders?: boolean }): void;
  /** Quits, then starts Acta again. */
  restart(): void;
  /** Copies the database, before an import. */
  snapshotFirst(): Promise<void>;
  /** In a thread: deletes `records` from the trash for good, then the older snapshots. */
  eraseSnapshots(records: TrashRef[]): Promise<Erased>;
  /** Where the long work is done: a thread, ended with `end`. */
  work(): ExchangeWork;
  /** The folders' Claude Code settings are no longer Acta's to write, or are again. */
  keepSettings(on: boolean): void;
  store: Store | null;
  vault: VaultSession | null;
  config: OpenConfig;
  lost: Lost | null;
  /** What an install that runs puts here: quitting would ask, and may be refused. */
  installing(): string | null;
  /** The app and its page go on with this store or an empty one, or look for the database again. */
  reopen(store?: Store | "empty", notice?: Notice): VaultSession | null;
}

interface Chosen {
  path: string;
  name: string;
  /** Holds what it read of the file, once `opened`. */
  work: ExchangeWork;
  opened: boolean;
  key: BackupKey | null;
}

/** The page's own fonts, beside the main process once built. */
const ASSETS = path.join(__dirname, "../renderer/assets");
const DOC_TYPES: Record<DocFormat, string> = { docx: "Word", pdf: "PDF" };
const TYPES = [{ name: "Acta", extensions: [BACKUP_EXTENSION] }];

export class ExchangeDesk {
  readonly #desk: Desk;
  #chosen: Chosen | null = null;
  /** The last file written, to show it. */
  #saved: string | null = null;
  /** Where the last backup or handover went. */
  #backups: string | null = null;
  /** Where the last document for a client went: not where backups are kept. */
  #docs: string | null = null;
  /** An import may be writing, be it to undo it all after a preview. Never fails. */
  #writing: Promise<unknown> | null = null;
  /** Cut short, it would leave in the snapshots what is gone from the database. */
  #erasing = false;
  readonly #works = new Set<ExchangeWork>();

  constructor(desk: Desk) {
    this.#desk = desk;
  }

  get #store(): Store {
    if (!this.#desk.store) throw invalid("there is no database");
    return this.#desk.store;
  }

  /** Ends once no import writes: a write here would hold the app until then. Null when none does. */
  get writing(): Promise<unknown> | null {
    return this.#writing;
  }

  async #write<T>(run: Promise<T>): Promise<T> {
    const { store } = this.#desk;
    const over = run.then(
      () => {},
      () => {},
    );
    this.#writing = over;
    // What cannot wait for `writing` waits in SQLite, however long it takes.
    store?.waitForOthers(true);
    try {
      return await run;
    } finally {
      if (this.#writing === over) {
        this.#writing = null;
        store?.waitForOthers(false);
      }
    }
  }

  #begin(): ExchangeWork {
    const work = this.#desk.work();
    this.#works.add(work);
    return work;
  }

  async #end(work: ExchangeWork): Promise<void> {
    await work.end();
    this.#works.delete(work);
  }

  /** As Acta quits, before anything else writes: an import that is not done is undone, an erase goes to its end. */
  get atWork(): boolean {
    return this.#works.size > 0 || this.#erasing;
  }

  async stop(): Promise<void> {
    this.close();
    const ended = Promise.all([...this.#works].map((work) => this.#end(work)));
    await this.#writing;
    await Promise.race([ended, setTimeout(STOP_MS)]);
    this.#works.clear();
  }

  // ---- out ----

  backup(projectId: number | null, files: boolean, passphrase: Buffer): Promise<SavedFile | null> {
    const store = this.#store;
    // Now, as the dialog said: the vault may lock while a place is chosen.
    const wrapping = this.#desk.vault?.backupWrap(passphrase) ?? null;
    // Told below, if it comes to that.
    wrapping?.catch(() => {});
    const what = { what: { projectId }, files, passphrase };
    return this.#save(backupName(new Date()), what, wrapping).then((saved) => {
      if (saved) {
        recordExport(store);
        this.#desk.dataChanged();
      }
      return saved;
    });
  }

  handover(selection: Handover, passphrase: Buffer): Promise<SavedFile | null> {
    const name = handoverName(project(this.#store, selection.projectId).title, new Date());
    return this.#save(name, { what: { handover: selection }, files: true, passphrase }, null);
  }

  async #save(
    name: string,
    what: Omit<Saving, "target" | "wrap">,
    wrapping: Promise<XVaultKey | null> | null,
  ): Promise<SavedFile | null> {
    const { filePath } = await dialog.showSaveDialog(this.#desk.window, {
      defaultPath: path.join(this.#backups ?? app.getPath("home"), name),
      filters: TYPES,
    });
    if (!filePath) return null;
    const wrap = await wrapping;
    const work = this.#begin();
    try {
      const saved = await work.save({ ...what, target: filePath, wrap });
      this.#saved = filePath;
      this.#backups = path.dirname(filePath);
      return saved;
    } finally {
      void this.#end(work);
    }
  }

  /** What the page shows is what is written: nothing is read again. */
  async clientDoc(doc: ClientDoc, format: DocFormat, name: string): Promise<{ name: string } | null> {
    const { filePath } = await dialog.showSaveDialog(this.#desk.window, {
      defaultPath: path.join(this.#docs ?? app.getPath("documents"), `${fileNameOf(name)}.${format}`),
      filters: [{ name: DOC_TYPES[format], extensions: [format] }],
    });
    if (!filePath) return null;
    try {
      await writeReplacing(filePath, [format === "pdf" ? await clientPdf(doc, ASSETS) : clientDocx(doc)]);
    } catch (error) {
      log(`client document: not written (${errorKind(error)})`);
      throw new ActaError("disk", "the file could not be written", { problem: errorKind(error) });
    }
    this.#docs = path.dirname(filePath);
    this.#saved = filePath;
    return { name: path.basename(filePath) };
  }

  showSaved(): void {
    if (this.#saved) shell.showItemInFolder(this.#saved);
  }

  // ---- in ----

  async choose(): ReturnType<ExchangeBridge["chooseImport"]> {
    this.close();
    const { filePaths } = await dialog.showOpenDialog(this.#desk.window, {
      properties: ["openFile"],
      filters: [...TYPES, { name: "*", extensions: ["*"] }],
    });
    const [file] = filePaths;
    if (!file) return null;
    const name = path.basename(file);
    try {
      await checkBackupFile(file);
    } catch (error) {
      return { name, refused: toWire(error) };
    }
    // Another one may have been chosen meanwhile.
    this.close();
    this.#chosen = { path: file, name, work: this.#begin(), opened: false, key: null };
    return { name, refused: null };
  }

  async open(passphrase: Buffer): Promise<OpenedBackup> {
    const chosen = this.#chosen;
    if (!chosen) throw invalid("no file was chosen");
    const { store } = this.#desk;
    const opening = chosen.work.open({ path: chosen.path, passphrase, alone: store === null });
    const { backup, key } = await this.#write(opening);
    if (chosen !== this.#chosen) {
      key?.key.fill(0);
      throw invalid("the import was given up");
    }
    // Only for an import that uses it: that of this very vault would outlive its lock.
    const { kind } = backup.report.vault;
    const useful = kind === "adopted" || kind === "other";
    if (!useful) key?.key.fill(0);
    chosen.key?.key.fill(0);
    chosen.key = useful ? key : null;
    chosen.opened = true;
    return { ...backup, vault: { ...backup.vault, opened: chosen.key !== null } };
  }

  async previewInto(into: ImportInto): Promise<Preview> {
    if (!this.#chosen?.opened) throw invalid("no file was opened");
    return this.#write(this.#chosen.work.preview(into));
  }

  async import(into: ImportInto | null): Promise<Imported | null> {
    const chosen = this.#chosen;
    if (!chosen?.opened) throw invalid("no file was opened");
    this.#chosen = null;
    const { store, vault } = this.#desk;
    try {
      if (!store) return await this.#recover(chosen);
      store.checkWritable();
      await this.#desk.snapshotFirst();
      const merged = await this.#write(chosen.work.merge(into));
      // The thread has written it for the CLI. Here, for what the Folders page says of it.
      refreshLinkIndex(store);
      this.#vaultImported(vault, merged, chosen.key);
      this.#desk.dataChanged({ folders: true });
      const { report } = merged;
      return { report, missing: await chosen.work.missing(), hadAutomatic: false };
    } catch (error) {
      chosen.key?.key.fill(0);
      throw error;
    } finally {
      void this.#end(chosen.work);
    }
  }

  /**
   * The key goes to the vault, which wipes it, or is wiped here. The import is
   * done: the entries that another vault sealed wait for this key, as they do
   * when the vault is locked, and are sealed again now when it is not.
   */
  #vaultImported(vault: VaultSession | null, { report, vault: file }: Merged, key: BackupKey | null) {
    if (!key) return;
    if (vault && report.vault.kind === "adopted") return vault.adopt(key);
    if (vault && file && report.vault.kind === "other" && report.vault.waiting > 0) {
      if (!vault.resealImported(file, key, report)) return vault.keepForUnlock(key);
    }
    key.key.fill(0);
  }

  close(): void {
    this.#chosen?.key?.key.fill(0);
    if (this.#chosen) void this.#end(this.#chosen.work);
    this.#chosen = null;
  }

  // ---- back, or away ----

  /** Before anything is written: what comes after it is a restart. */
  #canRestart(): void {
    const name = this.#desk.installing();
    if (name) throw new ActaError("disk", "an install is running", { problem: "installing", name });
  }

  restore(name: string): void {
    this.#canRestart();
    const store = this.#store;
    const snapshot = store.snapshots().find((one) => path.basename(one.path) === name);
    if (!snapshot) throw new ActaError("file_gone", "the snapshot is gone");
    store.restoreSnapshot(snapshot.path);
    store.setLocalValue(NOTICE_KEY, JSON.stringify({ kind: "restored", at: snapshot.takenAt } satisfies Notice));
    this.#desk.restart();
  }

  async eraseSnapshots(records: TrashRef[]): Promise<Erased> {
    const store = this.#store;
    store.checkWritable();
    this.#erasing = true;
    const erased = await this.#write(this.#desk.eraseSnapshots(records)).finally(() => {
      this.#erasing = false;
    });
    // The thread has written it for the hooks. Here, for what the Folders page says of it.
    refreshLinkIndex(store);
    this.#desk.dataChanged({ folders: true });
    return erased;
  }

  async reset(options: ResetOptions, anyway: boolean): Promise<number> {
    const { store, config, lost, keepSettings, restart, reopen } = this.#desk;
    if (!store) {
      // A database that is only busy, or that a newer Acta wrote, is in good health.
      if (!lost) throw invalid("the database may still be opened");
      const erased = eraseHere(config.dir, config.keys, options);
      if (!erased.done) throw new ActaError("disk", "the data is in use", { problem: erased.why });
      log(`reset: data erased, the database did not open (${erased.left} left)`);
      // Empty is empty: the data of an earlier Acta is not brought over again.
      reopen("empty");
      return 0;
    }
    this.#canRestart();
    keepSettings(false);
    try {
      const kept = await requestReset(store, options, anyway);
      if (kept > 0) return kept;
    } catch (error) {
      keepSettings(true);
      throw error;
    }
    restart();
    return 0;
  }

  resetScope(): Awaited<ReturnType<ExchangeBridge["resetScope"]>> {
    const { dir, legacy } = this.#desk.config;
    const models = path.join(dir, MODELS_DIR);
    return {
      models: fs.existsSync(models) && fs.readdirSync(models).length > 0,
      aside: fs
        .readdirSync(dir)
        .filter(isUnreadable)
        .map((name) => path.join(dir, name)),
      earlier: legacy && fs.existsSync(path.join(legacy.dir, DB_FILE)) ? legacy.dir : null,
    };
  }

  cancelReset(): void {
    this.#desk.keepSettings(true);
  }

  // ---- without a database ----

  startFromSnapshot(): void {
    const { config, lost, reopen } = this.#desk;
    if (!lost) throw invalid("the database is open");
    const snapshot = readableSnapshot(config);
    if (!snapshot) throw new ActaError("file_gone", "the snapshot is gone");
    const store = startFromSnapshot(config, lost.keptAs, snapshot);
    log("database: back to a snapshot, the unreadable one is kept");
    reopen(store, { kind: "restored", at: snapshot.takenAt });
  }

  startEmpty(): void {
    const { config, lost, reopen } = this.#desk;
    if (!lost) throw invalid("the database is open");
    const store = startEmpty(config, lost.keptAs);
    log("database: a new one, the unreadable one is kept");
    reopen(store);
  }

  async #recover({ work, key }: Chosen): Promise<null> {
    const { config, lost, reopen } = this.#desk;
    if (!lost) throw invalid("the database is open");
    const store = startEmpty(config, lost.keptAs);
    const failed: Notice = { kind: "recovery_failed", keptAs: lost.keptAs };
    // For the next start, if Acta quits before the end.
    store.setLocalValue(NOTICE_KEY, JSON.stringify(failed));
    let notice: Notice = failed;
    let merged: Merged | null = null;
    try {
      merged = await work.merge(null);
      const { report, hadAutomatic } = merged;
      notice = { kind: "recovered", imported: { report, missing: await work.missing(), hadAutomatic } };
      log("database: a new one from a backup, the unreadable one is kept");
    } catch (error) {
      log(`recovery: not imported (${errorKind(error)})`);
      store.setLocalValue(NOTICE_KEY, null);
    }
    const vault = reopen(store, notice);
    if (merged) this.#vaultImported(vault, merged, key);
    else key?.key.fill(0);
    return null;
  }
}

/** What needs no database, or must not wait: a lock least of all. */
const AT_ONCE: ReadonlySet<unknown> = new Set([
  "state",
  "touch",
  "lock",
  "asks",
  "dismiss",
  "revoke",
  "cancel",
  "importSeen",
]);

/** What may write to the database waits for an import that does (`writing`): here, it would hold the window until then. */
export const mayWrite = (channel: string, name: unknown): boolean =>
  channel === "call"
    ? typeof name === "string" && isApiName(name) && isCommand(name)
    : channel === "vault"
      ? !AT_ONCE.has(name)
      : /^(vault|sessions|files|voice|browser)\./.test(channel);

/** What opens a window of the system's needs the user's own key or click; a wrong argument is refused. */
export function handleExchange(desk: ExchangeDesk, retry: () => void, handle: Register, asked: () => boolean): void {
  const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
  const isTrashRef = (value: unknown): value is TrashRef => {
    const { kind, id } = (value ?? {}) as { kind?: unknown; id?: unknown };
    return isId(id) && typeof kind === "string" && (kind === "import" || Object.hasOwn(KINDS, kind));
  };
  const ids = (value: unknown): value is number[] => Array.isArray(value) && value.every(isId);
  const wrong = () => invalid("wrong arguments");
  const withPassphrase = async <T>(value: unknown, action: (passphrase: Buffer) => Promise<T>): Promise<T> => {
    if (typeof value !== "string") throw wrong();
    const passphrase = Buffer.from(value);
    try {
      return await action(passphrase);
    } finally {
      passphrase.fill(0);
    }
  };
  const into = (value: unknown): ImportInto | null => {
    const { projectId } = (value ?? {}) as { projectId?: unknown };
    return value === "own" ? "own" : isId(projectId) ? { projectId } : null;
  };
  const options = (value: unknown): ResetOptions => {
    const { signOut, voiceModels } = (value ?? {}) as Partial<ResetOptions>;
    return { signOut: signOut === true, voiceModels: voiceModels === true };
  };
  const answer = <T>(channel: string, action: (...args: unknown[]) => T | Promise<T>) =>
    handle(channel, async (...args): Promise<Result<T>> => {
      try {
        return { ok: await action(...args) };
      } catch (error) {
        const wire = toWire(error);
        if (wire.code === "internal") log(`${channel}: ${errorKind(error)}`);
        return { error: wire };
      }
    });

  answer("exchange.backup", (what) => {
    const { projectId, files, passphrase } = (what ?? {}) as Record<string, unknown>;
    if (!asked() || (projectId !== null && !isId(projectId))) throw wrong();
    return withPassphrase(passphrase, (secret) => desk.backup(projectId, files !== false, secret));
  });
  answer("exchange.handover", (what) => {
    const { projectId, epics, topics, passphrase } = (what ?? {}) as Record<string, unknown>;
    if (!asked() || !isId(projectId) || !ids(epics) || !ids(topics)) throw wrong();
    return withPassphrase(passphrase, (secret) => desk.handover({ projectId, epics, topics }, secret));
  });
  answer("exchange.clientDoc", (what) => {
    const { doc, format, name } = (what ?? {}) as Record<string, unknown>;
    const known = DOC_FORMATS.find((one) => one === format);
    if (!asked() || !known || typeof name !== "string" || !isClientDoc(doc)) throw wrong();
    return desk.clientDoc(doc, known, name);
  });
  handle("exchange.showSaved", () => asked() && desk.showSaved());
  handle("exchange.chooseImport", () => (asked() ? desk.choose() : null));
  answer("exchange.openImport", (passphrase) => withPassphrase(passphrase, (secret) => desk.open(secret)));
  answer("exchange.previewInto", (where) => desk.previewInto(into(where) ?? "own"));
  answer("exchange.import", (where) => {
    if (!asked()) throw wrong();
    return desk.import(into(where));
  });
  handle("exchange.closeImport", () => desk.close());
  answer("exchange.restore", (name) => {
    if (!asked() || typeof name !== "string") throw wrong();
    desk.restore(name);
    return null;
  });
  answer("exchange.eraseSnapshots", (records) => {
    if (!asked() || !Array.isArray(records) || !records.every(isTrashRef)) throw wrong();
    return desk.eraseSnapshots(records.map(({ kind, id }) => ({ kind, id })));
  });
  answer("exchange.reset", (what, anyway) => {
    if (!asked()) throw wrong();
    return desk.reset(options(what), anyway === true);
  });
  handle("exchange.resetScope", () => desk.resetScope());
  handle("exchange.cancelReset", () => desk.cancelReset());
  handle("exchange.retry", () => retry());
  answer("exchange.startFromSnapshot", () => {
    if (!asked()) throw wrong();
    desk.startFromSnapshot();
    return null;
  });
  answer("exchange.startEmpty", () => {
    if (!asked()) throw wrong();
    desk.startEmpty();
    return null;
  });
}
