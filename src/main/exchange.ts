/**
 * The user's own ways out of and into Acta: backups, handovers, imports,
 * snapshots, reset, and what is left when the database does not open. The
 * content of a file stays here: the page gets counts, titles and changes.
 */
import fs from "node:fs";
import path from "node:path";
import { app, type BrowserWindow, dialog, shell } from "electron";
import { DB_FILE, type OpenConfig } from "../core/db.ts";
import { ActaError, invalid, toWire } from "../core/error.ts";
import { BACKUP_EXTENSION, checkBackupFile, readBackup, recordExport, writeBackup } from "../core/exchange/backup.ts";
import { GAINS } from "../core/exchange/changes.ts";
import { exportFile } from "../core/exchange/export.ts";
import type { ExportFile } from "../core/exchange/format.ts";
import { type Handover, handoverFile } from "../core/exchange/handover.ts";
import { importFile, previewImport, reportIntoEmpty, safeFolders } from "../core/exchange/import.ts";
import { type ImportInto, importPlaces } from "../core/exchange/place.ts";
import { readableSnapshot, startEmpty, startFromSnapshot } from "../core/recover.ts";
import { eraseHere, type ResetOptions, requestReset } from "../core/reset.ts";
import { project } from "../core/store/records.ts";
import type { Store } from "../core/store/store.ts";
import { type BackupKey, openBackupKey } from "../core/vault/backup.ts";
import { MODELS_DIR } from "../core/voice/models.ts";
import { backupName, handoverName } from "../shared/backup-name.ts";
import type { ExchangeBridge, Imported, Lost, Notice, OpenedBackup, Preview, SavedFile } from "../shared/exchange.ts";
import type { Result } from "../shared/ipc.ts";
import type { Register } from "./ipc.ts";
import { errorKind, log } from "./log.ts";
import type { VaultSession } from "./vault/session.ts";

/** Kept in the database across a restart, then said once. */
export const NOTICE_KEY = "notice";

interface Desk {
  window: BrowserWindow;
  dataChanged(what?: { folders?: boolean }): void;
  /** Quits, then starts Acta again. */
  restart(): void;
  /** Copies the database, before an import. */
  snapshotFirst(): Promise<void>;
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
  file: ExportFile | null;
  key: BackupKey | null;
}

const TYPES = [{ name: "Acta", extensions: [BACKUP_EXTENSION] }];

export class ExchangeDesk {
  readonly #desk: Desk;
  #chosen: Chosen | null = null;
  #saved: string | null = null;

  constructor(desk: Desk) {
    this.#desk = desk;
  }

  get #store(): Store {
    if (!this.#desk.store) throw invalid("there is no database");
    return this.#desk.store;
  }

  // ---- out ----

  backup(projectId: number | null, files: boolean, passphrase: Buffer): Promise<SavedFile | null> {
    const store = this.#store;
    // Now, as the dialog said: the vault may lock while a place is chosen.
    const wrapping = this.#desk.vault?.backupWrap(passphrase) ?? null;
    // Told below, if it comes to that.
    wrapping?.catch(() => {});
    return this.#save(backupName(new Date()), passphrase, files, async () => {
      const file = exportFile(store, projectId);
      const wrap = await wrapping;
      if (wrap && file.vault?.uuid === wrap.key_id) file.vault.keys.push(wrap);
      return file;
    }).then((saved) => {
      if (saved) {
        recordExport(store);
        this.#desk.dataChanged();
      }
      return saved;
    });
  }

  handover(selection: Handover, passphrase: Buffer): Promise<SavedFile | null> {
    const store = this.#store;
    const name = handoverName(project(store, selection.projectId).title, new Date());
    return this.#save(name, passphrase, true, async () => handoverFile(store, selection));
  }

  async #save(
    name: string,
    passphrase: Buffer,
    files: boolean,
    read: () => Promise<ExportFile>,
  ): Promise<SavedFile | null> {
    const { filePath } = await dialog.showSaveDialog(this.#desk.window, {
      defaultPath: path.join(this.#saved ? path.dirname(this.#saved) : app.getPath("home"), name),
      filters: TYPES,
    });
    if (!filePath) return null;
    const file = await read();
    try {
      await writeBackup(this.#store, file, filePath, passphrase, { files, replace: true });
    } catch (error) {
      if (error instanceof ActaError) throw error;
      throw new ActaError("disk", "the file could not be written", { problem: errorKind(error) });
    }
    this.#saved = filePath;
    const { projects, epics, topics } = file;
    return { name: path.basename(filePath), projects: projects.length, epics: epics.length, topics: topics.length };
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
    this.#chosen = { path: file, name, file: null, key: null };
    return { name, refused: null };
  }

  async open(passphrase: Buffer): Promise<OpenedBackup> {
    const chosen = this.#chosen;
    if (!chosen) throw invalid("no file was chosen");
    const file = await readBackup(chosen.path, passphrase);
    const key = file.vault && (await openBackupKey(file.vault, passphrase));
    if (chosen !== this.#chosen) {
      key?.key.fill(0);
      throw invalid("the import was given up");
    }
    const { store } = this.#desk;
    const places = store && importPlaces(store, file);
    const preview = this.#preview(file, places ? places.suggested : null);
    // Only for an import that uses it: that of this very vault would outlive its lock.
    const { kind } = preview.report.vault;
    const useful = kind === "adopted" || kind === "other";
    if (!useful) key?.key.fill(0);
    chosen.key?.key.fill(0);
    chosen.key = useful ? key : null;
    chosen.file = file;
    const has = (by: string) =>
      file.vault?.keys.some(({ kind, key_id }) => kind === by && key_id === file.vault?.uuid) ?? false;
    return {
      ...preview,
      places,
      exportedAt: file.exported_at,
      version: file.version,
      projects: file.projects.length,
      vault: { opened: chosen.key !== null, recovery: has("recovery"), password: has("password") },
    };
  }

  #preview(file: ExportFile, into: ImportInto | null): Preview {
    const { store } = this.#desk;
    if (!store) return { report: reportIntoEmpty(file), changes: { rows: [], elsewhere: GAINS } };
    return previewImport(store, file, { into: into ?? undefined });
  }

  previewInto(into: ImportInto): Preview {
    if (!this.#chosen?.file) throw invalid("no file was opened");
    return this.#preview(this.#chosen.file, into);
  }

  async import(into: ImportInto | null): Promise<Imported | null> {
    const chosen = this.#chosen;
    if (!chosen?.file) throw invalid("no file was opened");
    const { file } = chosen;
    this.#chosen = null;
    const { store } = this.#desk;
    if (!store) return this.#recover(file, chosen.key);
    const { vault } = this.#desk;
    let resealed = false;
    try {
      store.checkWritable();
      await this.#desk.snapshotFirst();
      const report = importFile(store, file, {
        snapshot: false,
        into: into ?? undefined,
        after: (merged) => {
          if (vault && file.vault && chosen.key) resealed = vault.resealImported(file.vault, chosen.key, merged);
        },
      });
      const imported = { report, missing: await missingFolders(file), hadAutomatic: false };
      this.#vaultImported(vault, imported, resealed ? null : chosen.key);
      if (resealed) chosen.key?.key.fill(0);
      this.#desk.dataChanged({ folders: true });
      return imported;
    } catch (error) {
      chosen.key?.key.fill(0);
      throw error;
    }
  }

  /** The key goes to the vault, which wipes it, or is wiped here. */
  #vaultImported(vault: VaultSession | null, { report }: Imported, key: BackupKey | null): void {
    if (!key) return;
    if (vault && report.vault.kind === "adopted") vault.adopt(key);
    else if (vault && report.vault.kind === "other" && report.vault.waiting > 0) vault.keepForUnlock(key);
    else key.key.fill(0);
  }

  close(): void {
    this.#chosen?.key?.key.fill(0);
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

  resetScope(): { models: boolean; earlier: string | null } {
    const { dir, legacy } = this.#desk.config;
    const models = path.join(dir, MODELS_DIR);
    return {
      models: fs.existsSync(models) && fs.readdirSync(models).length > 0,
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

  async #recover(file: ExportFile, key: BackupKey | null): Promise<null> {
    const { config, lost, reopen } = this.#desk;
    if (!lost) throw invalid("the database is open");
    const store = startEmpty(config, lost.keptAs);
    try {
      const report = importFile(store, file);
      const hadAutomatic = file.folders.some(({ commit_mode }) => commit_mode !== "manual");
      const imported = { report, missing: await missingFolders(file), hadAutomatic };
      log("database: a new one from a backup, the unreadable one is kept");
      this.#vaultImported(reopen(store, { kind: "recovered", imported }), imported, key);
    } catch (error) {
      key?.key.fill(0);
      log(`recovery: not imported (${errorKind(error)})`);
      reopen(store, { kind: "recovery_failed", keptAs: lost.keptAs });
    }
    return null;
  }
}

async function missingFolders(file: ExportFile): Promise<number> {
  const found = await Promise.all(
    [...new Set(safeFolders(file))].map((folder) =>
      fs.promises.stat(folder).then(
        (stat) => stat.isDirectory(),
        () => false,
      ),
    ),
  );
  return found.filter((there) => !there).length;
}

/** What opens a window of the system's needs the user's own key or click; a wrong argument is refused. */
export function handleExchange(desk: ExchangeDesk, retry: () => void, handle: Register, asked: () => boolean): void {
  const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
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
