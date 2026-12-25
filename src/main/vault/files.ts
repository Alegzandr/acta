/**
 * The files the vault reads and writes: the one of a certificate, a private
 * key, a `.env`. The person picks them, only the main process reads them, and
 * the page is told their names.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { ContactLevel } from "../../core/model.ts";
import type { Store } from "../../core/store/store.ts";
import { entry } from "../../core/store/vault.ts";
import { type OpenBundle, privateKeyIn, readVaultFile } from "../../core/vault/file.ts";
import { type ImportedEntry, readExport } from "../../core/vault/import.ts";
import { FILE_MAX_BYTES, fileOf, holdsKey } from "../../core/vault/model.ts";
import type { EnvPreview, ExportPreview, FileKept, FileProblem, KeyKept, SourceFile } from "../../shared/vault.ts";
import { safeFileName } from "../copy-name.ts";
import { errorKind } from "../log.ts";
import { writeReplacing } from "../save-as.ts";
import type { VaultSession } from "./session.ts";

/** An export of thousands of entries with their notes. */
const EXPORT_MAX_BYTES = 16 * 1024 * 1024;
/** More than any `.env` that 200 variables fill. */
const ENV_MAX_BYTES = 1024 * 1024;

export interface FileParts {
  session: VaultSession;
  store: Store;
  /** The system's dialogs: null when the person changed their mind. */
  open: (extensions?: string[]) => Promise<string | null>;
  save: (name: string) => Promise<string | null>;
  trash: (file: string) => Promise<void>;
  /** Where a bundle is opened: apart from this process, which would wait for it. */
  openBundle?: OpenBundle;
}

export class VaultFiles {
  readonly #parts: FileParts;
  /** Locked with a password that is being asked. */
  #waiting: { id: number; file: string; bytes: Buffer } | null = null;
  /** Read from another manager's export, until the person says where it goes. */
  #export: { file: string; entries: ImportedEntry[] } | null = null;
  /** Moves on at each drop: a file being read then is not taken in. */
  #turn = 0;
  /** What was read and is still on the disk, readable, by token. */
  readonly #sources = new Map<number, string>();
  #tokens = 0;

  constructor(parts: FileParts) {
    this.#parts = parts;
  }

  /** The vault locked, or the dialog was closed. */
  drop(): void {
    this.#turn++;
    this.#waiting?.bytes.fill(0);
    this.#waiting = null;
    this.#export = null;
  }

  async #read(file: string, max: number): Promise<Buffer | FileProblem> {
    let handle: fs.FileHandle | null = null;
    try {
      handle = await fs.open(file, "r");
      const about = await handle.stat();
      if (!about.isFile()) return { problem: "unreadable", reason: "" };
      if (about.size > max) return { problem: "too_large" };
      // One byte more: it may have grown since.
      const bytes = Buffer.alloc(Math.min(about.size, max) + 1);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      return bytesRead > max ? { problem: "too_large" } : bytes.subarray(0, bytesRead);
    } catch (error) {
      return { problem: "unreadable", reason: errorKind(error) };
    } finally {
      await handle?.close();
    }
  }

  // ---- the file of a certificate ----

  /** Null when the person changed their mind. */
  async choose(id: number): Promise<FileKept | FileProblem | null> {
    this.#parts.session.use();
    const file = await this.#parts.open();
    return file === null ? null : this.take(id, file);
  }

  /** Null when it was given up meanwhile. */
  async take(id: number, file: string): Promise<FileKept | FileProblem | null> {
    this.#parts.session.use();
    this.drop();
    const turn = this.#turn;
    const bytes = await this.#read(file, FILE_MAX_BYTES);
    if (!Buffer.isBuffer(bytes)) return bytes;
    if (turn !== this.#turn) {
      bytes.fill(0);
      return null;
    }
    return this.#keep({ id, file, bytes }, null);
  }

  /** The password of the file that waits for one. Null when none waits any more. */
  async unlock(password: Buffer): Promise<FileKept | FileProblem | null> {
    const waiting = this.#waiting;
    // Taken: a second press finds none, rather than bytes the first is about to wipe.
    this.#waiting = null;
    try {
      return waiting && (await this.#keep(waiting, password));
    } finally {
      password.fill(0);
    }
  }

  async #keep(
    chosen: { id: number; file: string; bytes: Buffer },
    password: Buffer | null,
  ): Promise<FileKept | FileProblem | null> {
    const { id, file, bytes } = chosen;
    const turn = this.#turn;
    const name = path.basename(file);
    let waits = false;
    try {
      const read = await readVaultFile(name, bytes, password, this.#parts.openBundle);
      // Locked or given up: `drop` may have wiped the bytes under the reading.
      const over = turn !== this.#turn;
      if (typeof read === "string") {
        if (over) return null;
        waits = true;
        this.#waiting = chosen;
        return { problem: read, name };
      }
      try {
        if (over) return null;
        this.#parts.session.setFile(id, read);
      } finally {
        for (const secret of [read.sealed, read.privateKey, read.password]) secret?.fill(0);
      }
      return this.#kept(file, holdsKey(read.type, read.sealed !== null));
    } finally {
      if (!waits) bytes.fill(0);
    }
  }

  #sourceOf(file: string): SourceFile {
    this.#tokens++;
    this.#sources.set(this.#tokens, file);
    return { name: path.basename(file), token: this.#tokens };
  }
  #kept(file: string, secret: boolean): FileKept {
    return { source: secret ? this.#sourceOf(file) : null };
  }

  /** The path to delete by hand when the system would not. */
  async trashSource(token: number): Promise<{ left: string } | null> {
    const file = this.#sources.get(token);
    this.#sources.delete(token);
    if (file === undefined) return null;
    try {
      await this.#parts.trash(file);
      return null;
    } catch {
      return { left: file };
    }
  }

  async saveAs(id: number): Promise<{ file: string; key: boolean } | { failed: string } | null> {
    const { session, store, save } = this.#parts;
    session.use();
    const about = fileOf(entry(store, id));
    if (!about) return null;
    const target = await save(safeFileName(about.name));
    if (target === null) return null;
    // Read once it is known where it goes: the vault may have locked since, which refuses it.
    const bytes = session.fileBytes(id);
    if (!bytes) return null;
    try {
      await writeReplacing(target, [bytes], 0o600);
      const sealed = entry(store, id).secrets.some(({ field }) => field === "file");
      return { file: path.basename(target), key: holdsKey(about.type, sealed) };
    } catch (error) {
      return { failed: errorKind(error) };
    } finally {
      bytes.fill(0);
    }
  }

  // ---- the export of another password manager ----

  /** The page is told how many entries there are, and nothing of them. */
  async readExport(): Promise<ExportPreview | FileProblem | null> {
    this.#parts.session.use();
    const file = await this.#parts.open(["csv", "json"]);
    if (file === null) return null;
    // It may have locked under the dialog, which is a use besides.
    this.#parts.session.use();
    this.drop();
    const turn = this.#turn;
    const bytes = await this.#read(file, EXPORT_MAX_BYTES);
    if (!Buffer.isBuffer(bytes)) return bytes;
    const found = readExport(bytes.toString());
    bytes.fill(0);
    if (turn !== this.#turn) return null;
    const name = path.basename(file);
    if (!found) return { name, format: null };
    const { format, entries, skipped } = found;
    this.#export = { file, entries };
    return { name, format, entries: entries.length, skipped };
  }

  /** Null when nothing waits any more. */
  importExport(level: ContactLevel): { entries: number; source: SourceFile } | null {
    const found = this.#export;
    if (!found) return null;
    this.#parts.session.addImported(found.entries, level);
    this.#export = null;
    return { entries: found.entries.length, source: this.#sourceOf(found.file) };
  }

  // ---- a private key and a .env ----

  async chooseKey(id: number): Promise<KeyKept | FileProblem | null> {
    this.#parts.session.use();
    const file = await this.#parts.open();
    if (file === null) return null;
    const bytes = await this.#read(file, FILE_MAX_BYTES);
    if (!Buffer.isBuffer(bytes)) return bytes;
    const found = privateKeyIn(bytes.toString());
    bytes.fill(0);
    if (!found) return { problem: "no_key" };
    this.#parts.session.setSecret(id, "private_key", found.key);
    return { ...this.#kept(file, true), locked: found.locked };
  }

  async importEnv(id: number): Promise<EnvPreview | FileProblem | null> {
    this.#parts.session.use();
    const file = await this.#parts.open();
    if (file === null) return null;
    const bytes = await this.#read(file, ENV_MAX_BYTES);
    if (!Buffer.isBuffer(bytes)) return bytes;
    try {
      return { ...this.#parts.session.readEnvText(id, bytes.toString()), source: this.#sourceOf(file) };
    } finally {
      bytes.fill(0);
    }
  }
}
