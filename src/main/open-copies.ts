/**
 * Attached files open in another app (ADR 0012, amendment 2026-11-25). Each
 * one is a decrypted copy in a private folder of its own under `<data dir>/open`,
 * recorded in the database before it is written. What the other app saves
 * goes back, encrypted, as a new version; the copy is deleted when the app lets
 * go of it (Windows), when the user is done, as Acta quits and at the next start.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { ActaError, toWire, type WireError } from "../core/error.ts";
import { runsAsProgram } from "../core/files/tree.ts";
import { createPrivateDir } from "../core/fsutil.ts";
import type { AttachOwner } from "../core/model.ts";
import * as files from "../core/store/attachments.ts";
import { MAX_FILE_BYTES } from "../core/store/blobs.ts";
import { note } from "../core/store/notes.ts";
import { epic, topic } from "../core/store/records.ts";
import type { Store } from "../core/store/store.ts";
import { entry } from "../core/store/timeline.ts";
import type { CopyEvent, OpenCopyState } from "../shared/files.ts";
import { nameBudget, safeFileName } from "./copy-name.ts";

/** An app that opened the copy held it for at least this many looks. */
const HELD_POLLS = 2;
/** It let go once nothing held it for this many in a row. */
const FREE_POLLS = 5;
/** Some apps save by putting a new file in place of the old one. */
const RENAME_WAIT_MS = 2_000;
const LABEL_MAX = 40;

interface Copy {
  key: number;
  attachmentId: number;
  versionId: number | null;
  name: string;
  readOnly: boolean;
  refused: boolean;
  folder: string;
  file: string;
  /** The size and time of what Acta has. */
  seen: string;
  /** Those at the last look; null when the file was not there. */
  last: string | null;
  held: number;
  free: number;
}

export type Finish = { done: true; saved: boolean } | { done: false; refused: WireError | null };
export interface Recovered {
  saved: number;
  removed: number;
  kept: number;
}
type Saved = "new" | "same" | "retry" | WireError;

interface Options {
  store: Store;
  root: string;
  /** How many other programs hold a file open; null when that cannot be told. */
  holders: (file: string) => Promise<number | null>;
}

export class OpenCopies {
  readonly #store: Store;
  readonly #root: string;
  readonly #holders: Options["holders"];
  #list: Copy[] = [];
  #next = 1;

  constructor({ store, root, holders }: Options) {
    this.#store = store;
    this.#root = root;
    this.#holders = holders;
  }

  get list(): OpenCopyState[] {
    return this.#list.map(({ key, name, refused }) => ({ key, name, refused }));
  }

  file(key: number): string | null {
    return this.#list.find((copy) => copy.key === key)?.file ?? null;
  }

  /** The path of the copy, for the system to open: the one there is, or a new one. */
  open(attachmentId: number, versionId: number | null): string {
    const store = this.#store;
    const { name: stored, createdBy } = files.attachment(store, attachmentId);
    const name = safeFileName(stored, nameBudget(this.#root));
    if (runsAsProgram(name)) throw new ActaError("runs_as_program", "the file would run as a program");
    const open = this.#list.find((copy) => copy.attachmentId === attachmentId && copy.versionId === versionId);
    if (open) {
      if (fs.existsSync(open.file)) return open.file;
      this.#remove(open);
    }
    const content =
      versionId === null
        ? files.content(store, { id: attachmentId })
        : files.versionContent(store, { id: attachmentId, versionId });
    // Old versions, and files an agent made, are only for reading.
    const readOnly = versionId !== null || createdBy !== "human";
    createPrivateDir(this.#root);
    excludeFromBackup(this.#root);
    const dir = randomBytes(16).toString("hex");
    const folder = path.join(this.#root, dir);
    const file = path.join(folder, name);
    files.addOpenCopy(store, { dir, attachmentId, versionId, readOnly });
    try {
      fs.mkdirSync(folder, { mode: 0o700 });
      fs.writeFileSync(file, content, { flag: "wx", mode: 0o600, flush: true });
      if (readOnly) {
        markFromInternet(file);
        fs.chmodSync(file, 0o400);
      }
      this.#add({ attachmentId, versionId, name, readOnly, refused: false, folder, file });
    } catch (error) {
      if (removeFolder(folder)) files.removeOpenCopy(store, dir);
      throw error;
    }
    return file;
  }

  #add(copy: Omit<Copy, "key" | "seen" | "last" | "held" | "free">): void {
    const seen = stampOf(copy.file) as string;
    this.#list.push({ ...copy, key: this.#next++, seen, last: seen, held: 0, free: 0 });
  }

  /**
   * One look at every copy. A changed one is saved back once it is the same
   * at two looks in a row, so never half written.
   */
  async poll(): Promise<CopyEvent[]> {
    const events: CopyEvent[] = [];
    for (const copy of [...this.#list]) {
      const now = stampOf(copy.file);
      if (now === null) {
        copy.last = null;
        continue;
      }
      let settled = now === copy.seen;
      if (!settled && copy.readOnly) {
        copy.seen = now;
        settled = true;
      } else if (!settled && copy.last === now) {
        const saved = this.#saveBack(copy.file, copy.attachmentId);
        if (typeof saved === "object") {
          // Not tried again until it changes again.
          copy.seen = now;
          this.#refuse(copy, true);
          events.push({ kind: "failed", key: copy.key, name: copy.name, reason: saved });
        } else if (saved !== "retry") {
          if (saved === "new")
            events.push({ kind: "saved", key: copy.key, to: ownerLabel(this.#store, copy.attachmentId) });
          // What was saved while this was read is for the next look.
          settled = stampOf(copy.file) === now;
          if (settled) {
            copy.seen = now;
            this.#refuse(copy, false);
          }
        }
      }
      copy.last = now;
      const holders = await this.#holders(copy.file);
      if (!this.#list.includes(copy) || holders === null) continue;
      if (holders > 0) {
        copy.held++;
        copy.free = 0;
      } else if (copy.held >= HELD_POLLS && ++copy.free >= FREE_POLLS && settled && !copy.refused) {
        // Asked again: it may have been saved while Windows was asked who holds it.
        if (stampOf(copy.file) === copy.seen && this.#remove(copy)) events.push({ kind: "released", key: copy.key });
      }
    }
    return events;
  }

  /** Done with it: a last save back, then the copy goes. It stays when the file is locked or refused. */
  async finish(key: number): Promise<Finish> {
    const copy = this.#list.find((one) => one.key === key);
    if (!copy) return { done: true, saved: false };
    let saved: Saved = "same";
    if (!copy.readOnly) {
      const until = Date.now() + RENAME_WAIT_MS;
      while (!fs.existsSync(copy.file) && Date.now() < until) await pause(100);
      if (!this.#list.includes(copy)) return { done: true, saved: false };
      if (fs.existsSync(copy.file)) saved = this.#saveBack(copy.file, copy.attachmentId);
      if (saved === "retry") return { done: false, refused: null };
      if (typeof saved === "object") {
        this.#refuse(copy, true);
        return { done: false, refused: saved };
      }
    }
    return this.#remove(copy) ? { done: true, saved: saved === "new" } : { done: false, refused: null };
  }

  /** Deletes a copy without saving it. */
  discard(key: number): boolean {
    const copy = this.#list.find((one) => one.key === key);
    return !copy || this.#remove(copy);
  }

  /** As Acta quits. What cannot go now is for the next start. */
  async finishAll(): Promise<{ saved: number; kept: number }> {
    let saved = 0;
    for (const { key } of [...this.#list]) {
      const finished = await this.finish(key);
      if (finished.done && finished.saved) saved++;
    }
    removeEmpty(this.#root);
    return { saved, kept: this.#list.length };
  }

  /**
   * What the last run left, after a crash or a refusal: saved back when it
   * changed, then deleted. What stays is listed again. Only what the database
   * records is looked at.
   */
  recover(): Recovered {
    const done: Recovered = { saved: 0, removed: 0, kept: 0 };
    const store = this.#store;
    if (!store.writable) return done;
    for (const { dir, attachmentId, versionId, readOnly, refused } of files.openCopies(store)) {
      if (!/^[0-9a-f]{32}$/.test(dir)) continue;
      const folder = path.join(this.#root, dir);
      if (!fs.existsSync(folder)) {
        files.removeOpenCopy(store, dir);
        continue;
      }
      const stored = attempt(() => files.attachmentAny(store, attachmentId));
      const file = stored ? path.join(folder, safeFileName(stored.name, nameBudget(this.#root))) : onlyFile(folder);
      const keep = (nowRefused: boolean) => {
        done.kept++;
        if (!file || !isFile(file)) return;
        this.#add({ attachmentId, versionId, name: path.basename(file), readOnly, refused, folder, file });
        if (nowRefused) this.#refuse(this.#list.at(-1) as Copy, true);
      };
      // Purged since: there is nowhere to save it.
      if (!stored) {
        keep(true);
        continue;
      }
      if (!file || !isFile(file)) {
        keep(false);
        continue;
      }
      if (!readOnly && versionId === null && stored.createdBy === "human") {
        const saved = this.#saveBack(file, attachmentId);
        if (saved === "retry" || typeof saved === "object") {
          keep(typeof saved === "object");
          continue;
        }
        if (saved === "new") done.saved++;
      }
      if (removeFolder(folder)) {
        files.removeOpenCopy(store, dir);
        done.removed++;
      } else keep(false);
    }
    removeEmpty(this.#root);
    return done;
  }

  #refuse(copy: Copy, refused: boolean): void {
    if (copy.refused === refused) return;
    copy.refused = refused;
    attempt(() => files.setOpenCopyRefused(this.#store, path.basename(copy.folder), refused));
  }

  #remove(copy: Copy): boolean {
    if (!removeFolder(copy.folder)) return false;
    this.#list = this.#list.filter((one) => one !== copy);
    // Left behind, the next start clears it.
    attempt(() => files.removeOpenCopy(this.#store, path.basename(copy.folder)));
    return true;
  }

  /** "retry": locked, being written, or the database is busy. Anything else that stops it is a refusal. */
  #saveBack(file: string, id: number): Saved {
    try {
      const { size } = fs.statSync(file);
      if (size > MAX_FILE_BYTES) throw new ActaError("too_large", "the file is too large", { size });
      const { hash } = files.stage(this.#store, fs.readFileSync(file));
      return files.replaceContent(this.#store, { id, hash }, "human") ? "new" : "same";
    } catch (error) {
      const refused = error instanceof ActaError && error.code !== "read_only" && error.code !== "file_gone";
      return refused ? toWire(error) : "retry";
    }
  }
}

function attempt<T>(action: () => T): T | null {
  try {
    return action();
  } catch {
    return null;
  }
}

const isFile = (file: string) => attempt(() => fs.statSync(file).isFile()) ?? false;

/** Its size and its time; null when it is not there. */
function stampOf(file: string): string | null {
  const stat = attempt(() => fs.statSync(file, { bigint: true }));
  return stat ? `${stat.size} ${stat.mtimeNs}` : null;
}

/** The file of a folder whose name is no longer known. */
function onlyFile(folder: string): string | null {
  const found = (attempt(() => fs.readdirSync(folder)) ?? []).map((name) => path.join(folder, name)).filter(isFile);
  return found.length === 1 ? (found[0] as string) : null;
}

/** The copy, and what the other app left beside it. False when something is still held. */
function removeFolder(folder: string): boolean {
  try {
    for (const name of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
      const file = path.join(folder, name);
      // Windows does not delete what is only for reading.
      if (process.platform === "win32") attempt(() => fs.chmodSync(file, 0o600));
    }
    fs.rmSync(folder, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

const removeEmpty = (root: string) => attempt(() => fs.rmdirSync(root));

/** So that the other app opens it with its protections on. */
function markFromInternet(file: string): void {
  if (process.platform === "win32") {
    attempt(() => fs.writeFileSync(`${file}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n"));
  } else if (process.platform === "darwin") {
    const seconds = Math.floor(Date.now() / 1000).toString(16);
    setAttribute("-w", "com.apple.quarantine", `0081;${seconds};Acta;`, file);
  }
}

/** What `tmutil addexclusion` writes: "com.apple.backupd" as a binary property list. */
const EXCLUDED = `62706c6973743030${"5f1011"}${Buffer.from("com.apple.backupd").toString("hex")}08${"0000000000000101"}${"0000000000000001"}${"0000000000000000"}${"000000000000001c"}`;

/** The copies are never in a Time Machine backup. */
function excludeFromBackup(root: string): void {
  if (process.platform === "darwin") {
    setAttribute("-wx", "com.apple.metadata:com_apple_backup_excludeItem", EXCLUDED, root);
  }
}

function setAttribute(...args: string[]): void {
  execFile("/usr/bin/xattr", args, () => {});
}

/** Where a file is, for "Saved back to": the first line of its note, or the title of its record. */
export function ownerLabel(store: Store, attachmentId: number): string {
  const title = (owner: AttachOwner): string => {
    switch (owner.kind) {
      case "note": {
        const line = [
          ...(
            note(store, owner.id)
              .text.split("\n")
              .find((one) => one.trim()) ?? ""
          ).trim(),
        ];
        return line.length > LABEL_MAX
          ? `${line
              .slice(0, LABEL_MAX - 1)
              .join("")
              .trimEnd()}…`
          : line.join("");
      }
      case "entry":
        return topic(store, entry(store, owner.id).topicId).title;
      case "topic":
        return topic(store, owner.id).title;
      case "epic":
        return epic(store, owner.id).title;
    }
  };
  return attempt(() => title(files.attachmentAny(store, attachmentId).owner)) ?? "";
}
