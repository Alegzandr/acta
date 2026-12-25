/**
 * What backups, handovers and imports do with the database and their files.
 * Seconds for years of work, so Acta runs it in a thread (`exchange-thread.ts`)
 * with a connection of its own. The vault stays with the main process: only
 * the key that a file brings leaves here.
 */
import fs from "node:fs";
import path from "node:path";
import { ActaError, invalid } from "../core/error.ts";
import { readBackup, writeBackup } from "../core/exchange/backup.ts";
import { GAINS, type ImportChanges } from "../core/exchange/changes.ts";
import { exportFile } from "../core/exchange/export.ts";
import type { ExportFile, XVault, XVaultKey } from "../core/exchange/format.ts";
import { type Handover, handoverFile } from "../core/exchange/handover.ts";
import { importFile, previewImport, reportIntoEmpty, safeFolders } from "../core/exchange/import.ts";
import { type ImportInto, type ImportReport, importPlaces } from "../core/exchange/place.ts";
import type { Store } from "../core/store/store.ts";
import { type BackupKey, openBackupKey } from "../core/vault/backup.ts";
import type { OpenedBackup, Preview, SavedFile } from "../shared/exchange.ts";
import { errorKind } from "./log.ts";

/** Kept in the database across a restart, then said once. */
export const NOTICE_KEY = "notice";

export interface Saving {
  what: { projectId: number | null } | { handover: Handover };
  target: string;
  files: boolean;
  passphrase: Buffer;
  /** Of the vault's key, for a backup made while it was unlocked. */
  wrap: XVaultKey | null;
}

export interface Opening {
  path: string;
  passphrase: Buffer;
  /** The database is not there: everything would be new. */
  alone: boolean;
}

/** `vault.opened` is the main process's to say: it keeps the key or not. */
export interface Opened {
  backup: OpenedBackup;
  key: BackupKey | null;
}

export interface Merged {
  report: ImportReport;
  hadAutomatic: boolean;
  vault: XVault | null;
}

/** The same work wherever it runs. */
export interface ExchangeWork {
  save(what: Saving): Promise<SavedFile>;
  /** Reads a backup, and keeps it for the two that follow. */
  open(what: Opening): Promise<Opened>;
  preview(into: ImportInto | null): Promise<Preview>;
  merge(into: ImportInto | null): Promise<Merged>;
  /** The file's working folders that are not on this computer. A drive that does not answer takes its time. */
  missing(): Promise<number>;
  /** What runs is given up, and nothing of it is kept. Then the database is let go. */
  end(): Promise<void>;
}

const said = (changes: ImportChanges) => JSON.stringify(changes);

export class LocalWork implements ExchangeWork {
  readonly #open: () => Store;
  #store: Store | null = null;
  #file: ExportFile | null = null;
  #alone = false;

  /** `open` is called once something needs the database. */
  constructor(open: () => Store) {
    this.#open = open;
  }

  #data(): Store {
    this.#store ??= this.#open();
    return this.#store;
  }

  #read(): ExportFile {
    if (!this.#file) throw invalid("no file was opened");
    return this.#file;
  }

  async save({ what, target, files, passphrase, wrap }: Saving): Promise<SavedFile> {
    const store = this.#data();
    const file = "handover" in what ? handoverFile(store, what.handover) : exportFile(store, what.projectId);
    if (wrap && file.vault?.uuid === wrap.key_id) file.vault.keys.push(wrap);
    try {
      await writeBackup(store, file, target, passphrase, { files, replace: true });
    } catch (error) {
      if (error instanceof ActaError) throw error;
      throw new ActaError("disk", "the file could not be written", { problem: errorKind(error) });
    }
    const { projects, epics, topics } = file;
    return { name: path.basename(target), projects: projects.length, epics: epics.length, topics: topics.length };
  }

  async open({ path: from, passphrase, alone }: Opening): Promise<Opened> {
    const file = await readBackup(from, passphrase);
    const key = file.vault && (await openBackupKey(file.vault, passphrase));
    try {
      this.#alone = alone;
      const places = alone ? null : importPlaces(this.#data(), file);
      const has = (by: string) =>
        file.vault?.keys.some(({ kind, key_id }) => kind === by && key_id === file.vault?.uuid) ?? false;
      const backup: OpenedBackup = {
        ...this.#preview(file, places ? places.suggested : null),
        places,
        exportedAt: file.exported_at,
        version: file.version,
        projects: file.projects.length,
        vault: { opened: key !== null, recovery: has("recovery"), password: has("password") },
      };
      this.#file = file;
      return { backup, key };
    } catch (error) {
      key?.key.fill(0);
      throw error;
    }
  }

  #preview(file: ExportFile, into: ImportInto | null): Preview {
    if (this.#alone) return { report: reportIntoEmpty(file), changes: said({ rows: [], elsewhere: GAINS }) };
    const { report, changes } = previewImport(this.#data(), file, { into: into ?? undefined });
    return { report, changes: said(changes) };
  }

  async preview(into: ImportInto | null): Promise<Preview> {
    return this.#preview(this.#read(), into);
  }

  async merge(into: ImportInto | null): Promise<Merged> {
    const file = this.#read();
    const store = this.#data();
    const report = store.write(() => {
      const merged = importFile(store, file, { snapshot: false, into: into ?? undefined });
      // The next start says that a recovery failed, unless it is there whole.
      if (this.#alone) store.setLocalValue(NOTICE_KEY, null);
      return merged;
    });
    const hadAutomatic = this.#alone && file.folders.some(({ commit_mode }) => commit_mode !== "manual");
    return { report, hadAutomatic, vault: file.vault };
  }

  async missing(): Promise<number> {
    const folders = new Set(safeFolders(this.#read()));
    const found = await Promise.all(
      [...folders].map((folder) =>
        fs.promises.stat(folder).then(
          (stat) => stat.isDirectory(),
          () => false,
        ),
      ),
    );
    return found.filter((there) => !there).length;
  }

  async end(): Promise<void> {
    this.#file = null;
    this.#store?.close();
    this.#store = null;
  }
}
