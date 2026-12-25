/**
 * Attached files open in another app (ADR 0012, amendment 2026-11-25). Each
 * one is a decrypted copy in a private folder of its own under `<data dir>/open`,
 * recorded in the database before it is written. What the other app saves
 * goes back, encrypted, as a new version; the copy is deleted when the app lets
 * go of it (Windows), when the user is done, as Acta quits and at the next start.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { ActaError, toWire, type WireError } from "../core/error.ts";
import { runsAsProgram } from "../core/files/tree.ts";
import { createPrivateDir } from "../core/fsutil.ts";
import type { Attachment, AttachOwner } from "../core/model.ts";
import * as files from "../core/store/attachments.ts";
import { hashOf, MAX_FILE_BYTES } from "../core/store/blobs.ts";
import { note } from "../core/store/notes.ts";
import { epic, topic } from "../core/store/records.ts";
import type { Store } from "../core/store/store.ts";
import { entry } from "../core/store/timeline.ts";
import type { CopyEvent, OpenCopyState } from "../shared/files.ts";
import { LANGUAGES, type Language } from "../shared/preferences.ts";
import { nameBudget, safeFileName, versionFileName } from "./copy-name.ts";

/** An app that opened the copy held it for at least this many looks. */
const HELD_POLLS = 2;
/** It let go once nothing held it for this many in a row. */
const FREE_POLLS = 5;
/** A save that lands while the last one is read is waited for, this many times. */
const LAST_SAVES = 5;
/** No attachment has it: a copy whose file is no longer in Acta. */
const NO_ATTACHMENT = 0;
/** Some apps save by putting a new file in place of the old one. */
const RENAME_WAIT_MS = 2_000;
const LABEL_MAX = 40;
/** Locks, temporary files and backups that other apps leave beside the file they edit. */
const LEFT_BY_APPS =
  /^(~.*|\._.*|\.~lock\..*#|\..*\.sw[a-p]|\.DS_Store|Thumbs\.db|desktop\.ini|.*~|.*\.(tmp|bak|wbk)|.*\.sb-[0-9a-f]+-\w+)$/i;

interface Copy {
  key: number;
  attachmentId: number;
  /** Ids are used again after a snapshot is put back, this is not. Null when Acta no longer has the file. */
  uuid: string | null;
  versionId: number | null;
  name: string;
  readOnly: boolean;
  refused: boolean;
  folder: string;
  file: string;
  /** The hash of what was written there; null for a copy of an earlier run. */
  given: string | null;
  /** The size and time of what Acta has; null while it is not known to have it. */
  seen: string | null;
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
type Saved = "new" | "same" | "changed" | "retry" | WireError;

interface Options {
  store: Store;
  root: string;
  /** What the name of an old version is written in. */
  language: () => Language;
  /** How many other programs hold a file open; null when that cannot be told. */
  holders: (file: string) => Promise<number | null>;
}

export class OpenCopies {
  readonly #store: Store;
  readonly #root: string;
  readonly #holders: Options["holders"];
  readonly #language: Options["language"];
  #list: Copy[] = [];
  #next = 1;
  /** The database was too busy to tell all that the last run left. */
  #waiting = false;

  constructor({ store, root, holders, language }: Options) {
    this.#store = store;
    this.#root = root;
    this.#holders = holders;
    this.#language = language;
  }

  get list(): OpenCopyState[] {
    return this.#list.map(({ key, name, refused, seen }) => ({
      key,
      name,
      refused,
      unsaved: refused || seen === null,
    }));
  }

  /** What the last run left is still to be saved back, at the next look. */
  get waiting(): boolean {
    return this.#waiting;
  }

  /** The copy, or its folder when the other app left something else there. */
  file(key: number): string | null {
    const copy = this.#list.find((one) => one.key === key);
    return copy ? (fs.existsSync(copy.file) ? copy.file : copy.folder) : null;
  }

  /** The path of the copy, for the system to open: the one there is, or a new one. */
  open(attachmentId: number, versionId: number | null): string {
    // An older copy of the same file is saved back before a newer one is made.
    if (this.#waiting) this.recover();
    const store = this.#store;
    const { name: stored, createdBy, uuid } = files.attachment(store, attachmentId);
    const version = versionId === null ? null : files.versions(store, attachmentId).find(({ id }) => id === versionId);
    const budget = nameBudget(this.#root);
    const name = version
      ? versionFileName(stored, version.replacedAt, this.#language(), budget)
      : safeFileName(stored, budget);
    if (runsAsProgram(name)) throw new ActaError("runs_as_program", "the file would run as a program");
    const same = this.#list.filter((copy) => copy.uuid === uuid && copy.versionId === versionId);
    const open = same.find((copy) => fs.existsSync(copy.file));
    if (open) return open.file;
    for (const gone of same) if (!this.#keepsWork(gone)) this.#remove(gone);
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
      this.#add(
        { attachmentId, uuid, versionId, name, readOnly, refused: false, folder, file, given: hashOf(content) },
        true,
      );
    } catch (error) {
      if (removeFolder(folder)) files.removeOpenCopy(store, dir);
      throw error;
    }
    return file;
  }

  #add(copy: Omit<Copy, "key" | "seen" | "last" | "held" | "free">, known: boolean): void {
    const now = stampOf(copy.file);
    this.#list.push({ ...copy, key: this.#next++, seen: known ? now : null, last: now, held: 0, free: 0 });
  }

  /**
   * One look at every copy. A changed one is saved back once it is the same
   * at two looks in a row, so never half written.
   */
  async poll(): Promise<CopyEvent[]> {
    const events: CopyEvent[] = [];
    if (this.#waiting) this.recover();
    this.#recordAgain();
    for (const copy of [...this.#list]) {
      const now = stampOf(copy.file);
      if (now === null) {
        copy.last = null;
        continue;
      }
      let settled = now === copy.seen;
      if (!settled && copy.readOnly) {
        if (copy.last === now) {
          copy.seen = now;
          settled = true;
          const { refused } = copy;
          const reason = this.#keepsWork(copy);
          if (!reason) this.#refuse(copy, false);
          else if (!refused) events.push({ kind: "failed", key: copy.key, name: copy.name, reason });
        }
      } else if (!settled && copy.last === now) {
        const saved = this.#saveBack(copy);
        if (typeof saved === "object") {
          // Not tried again until it changes again.
          copy.seen = now;
          this.#refuse(copy, true);
          events.push({ kind: "failed", key: copy.key, name: copy.name, reason: saved });
        } else if (saved === "new" || saved === "same") {
          if (saved === "new")
            events.push({ kind: "saved", key: copy.key, to: ownerLabel(this.#store, copy.attachmentId) });
          settled = true;
          copy.seen = now;
          this.#refuse(copy, false);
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
        if (stampOf(copy.file) !== copy.seen) continue;
        const reason = this.#keepsWork(copy);
        if (reason) events.push({ kind: "failed", key: copy.key, name: copy.name, reason });
        else if (this.#remove(copy)) events.push({ kind: "released", key: copy.key });
      }
    }
    return events;
  }

  /** Done with it: a last save back, then the copy goes. It stays when the file is locked or refused. */
  async finish(key: number): Promise<Finish> {
    const copy = this.#list.find((one) => one.key === key);
    if (!copy) return { done: true, saved: false };
    let saved: Saved = "same";
    if (!copy.readOnly && !this.#isSaved(copy)) {
      const until = Date.now() + RENAME_WAIT_MS;
      while (!fs.existsSync(copy.file) && Date.now() < until) await pause(100);
      if (!this.#list.includes(copy)) return { done: true, saved: false };
      saved = this.#saveBack(copy);
      for (let i = 1; saved === "changed" && i < LAST_SAVES; i++) {
        await pause(100);
        if (!this.#list.includes(copy)) return { done: true, saved: false };
        saved = this.#saveBack(copy);
      }
      if (saved === "changed" || saved === "retry") return { done: false, refused: null };
      if (typeof saved === "object") {
        this.#refuse(copy, true);
        return { done: false, refused: saved };
      }
    }
    const work = this.#keepsWork(copy);
    if (work) return { done: false, refused: work };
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
   * records is looked at. What a busy database cannot tell is asked again at the next look.
   */
  recover(): Recovered {
    const done: Recovered = { saved: 0, removed: 0, kept: 0 };
    const store = this.#store;
    if (!store.writable) return done;
    const rows = attempt(() => files.openCopies(store));
    this.#waiting = rows === null;
    const listed = new Set(this.#list.map((copy) => path.basename(copy.folder)));
    for (const { dir, attachmentId, versionId, readOnly, refused } of rows ?? []) {
      if (!/^[0-9a-f]{32}$/.test(dir) || listed.has(dir)) continue;
      const folder = path.join(this.#root, dir);
      if (!fs.existsSync(folder)) {
        attempt(() => files.removeOpenCopy(store, dir));
        continue;
      }
      const stored = this.#stored(attachmentId);
      if (stored === "unknown") {
        this.#waiting = true;
        continue;
      }
      const file = this.#fileIn(folder, stored, versionId);
      const uuid = stored?.uuid ?? null;
      const kept = file ?? folder;
      const copy = {
        attachmentId,
        uuid,
        versionId,
        name: path.basename(kept),
        readOnly,
        refused,
        folder,
        file: kept,
        given: null,
      };
      const keep = (known: boolean, nowRefused = false) => {
        done.kept++;
        this.#add(copy, known);
        if (nowRefused) this.#refuse(this.#list.at(-1) as Copy, true);
      };
      if (!file && !isEmpty(folder)) {
        // Which one is the copy cannot be told.
        keep(false, true);
        continue;
      }
      // An old version is never saved back.
      if (versionId === null && !isEmpty(folder)) {
        // Purged since: there is nowhere to save it. Or only something else is there.
        if (!stored || !file || !isFile(file)) {
          keep(false, true);
          continue;
        }
        if (!readOnly && stored.createdBy === "human") {
          const saved = this.#saveBack(copy);
          if (saved !== "new" && saved !== "same") {
            keep(typeof saved === "object", typeof saved === "object");
            continue;
          }
          if (saved === "new") done.saved++;
        }
      }
      if (this.#workIn(copy)) keep(true, true);
      else if (removeFolder(folder)) {
        attempt(() => files.removeOpenCopy(store, dir));
        done.removed++;
      } else keep(true);
    }
    removeEmpty(this.#root);
    return done;
  }

  /** The copy in the folder of an earlier run. */
  #fileIn(folder: string, stored: Attachment | null, versionId: number | null): string | null {
    if (!stored) return onlyFile(folder);
    const budget = nameBudget(this.#root);
    if (versionId === null) return path.join(folder, safeFileName(stored.name, budget));
    // Named by its time, in the language of that day.
    const version = attempt(() => files.versions(this.#store, stored.id))?.find(({ id }) => id === versionId);
    const names = version ? LANGUAGES.map((one) => versionFileName(stored.name, version.replacedAt, one, budget)) : [];
    return names.map((name) => path.join(folder, name)).find(isFile) ?? onlyFile(folder);
  }

  /**
   * Work that is only in the folder of a copy, and would go with it: what a
   * person saved beside it, or in a copy that is only for reading.
   */
  #workIn(copy: Pick<Copy, "file" | "folder" | "attachmentId" | "uuid" | "readOnly" | "given">): ActaError | null {
    // Left by an earlier run, and which file is the copy cannot be told: all of them count.
    if (copy.file === copy.folder && !isEmpty(copy.folder)) {
      return new ActaError("copy_changed", "the copy cannot be told from what is beside it");
    }
    const beside = leftBeside(copy.folder, copy.file);
    if (beside) return new ActaError("left_beside", "another file is in the folder of the copy", { file: beside });
    if (copy.readOnly && isFile(copy.file) && this.#changed(copy)) {
      return new ActaError("copy_changed", "a copy only for reading was changed");
    }
    return null;
  }

  /** The copy stays, and says why, until its work is taken elsewhere or the user deletes it. */
  #keepsWork(copy: Copy): WireError | null {
    const work = this.#workIn(copy);
    if (!work) return null;
    this.#refuse(copy, true);
    return toWire(work);
  }

  /** The content is neither what was opened nor one that Acta has of the file. When that cannot be told, it is kept. */
  #changed(copy: Pick<Copy, "file" | "attachmentId" | "uuid" | "given">): boolean {
    const hash = attempt(() => hashOfFile(copy.file));
    return hash === null || (hash !== copy.given && !this.#has(copy, hash));
  }

  /** Acta has this content of the file, now or in a version. */
  #has(copy: Pick<Copy, "attachmentId" | "uuid">, hash: string): boolean {
    const { attachmentId: id } = copy;
    return attempt(() => this.#isStored(copy) && files.hasContent(this.#store, { id, hash })) ?? false;
  }

  /** Untouched since Acta had it. Saving it again could put it back over a newer one, saved from another copy. */
  #isSaved(copy: Copy): boolean {
    if (copy.refused || copy.seen === null || stampOf(copy.file) !== copy.seen) return false;
    const hash = attempt(() => hashOfFile(copy.file));
    if (hash === null) return false;
    // Never edited, and its file purged since: it goes too.
    return this.#has(copy, hash) || (hash === copy.given && attempt(() => this.#isStored(copy)) === false);
  }

  #refuse(copy: Copy, refused: boolean): void {
    if (copy.refused === refused) return;
    copy.refused = refused;
    this.#record(copy);
  }

  #record(copy: Copy): void {
    const { folder, versionId, readOnly, refused } = copy;
    attempt(() => {
      const attachmentId = this.#isStored(copy) ? copy.attachmentId : NO_ATTACHMENT;
      files.updateOpenCopy(this.#store, { dir: path.basename(folder), attachmentId, versionId, readOnly, refused });
    });
  }

  /** The file, null when it is no longer in Acta, "unknown" when the database cannot tell now. */
  #stored(attachmentId: number): Attachment | null | "unknown" {
    try {
      return files.attachmentAny(this.#store, attachmentId);
    } catch (error) {
      return error instanceof ActaError && error.code === "not_found" ? null : "unknown";
    }
  }

  /** Without its row, the next start would not find a copy: a restore that was cut short may have lost it. */
  #recordAgain(): void {
    const known = attempt(() => new Set(files.openCopies(this.#store).map(({ dir }) => dir)));
    if (!known) return;
    for (const copy of this.#list) if (!known.has(path.basename(copy.folder))) this.#record(copy);
  }

  /** The id still names the file that was opened. */
  #isStored({ attachmentId, uuid }: Pick<Copy, "attachmentId" | "uuid">): boolean {
    try {
      return files.attachmentAny(this.#store, attachmentId).uuid === uuid;
    } catch (error) {
      if (error instanceof ActaError && error.code === "not_found") return false;
      throw error;
    }
  }

  #remove(copy: Copy): boolean {
    if (!removeFolder(copy.folder)) return false;
    this.#list = this.#list.filter((one) => one !== copy);
    // Left behind, the next start clears it.
    attempt(() => files.removeOpenCopy(this.#store, path.basename(copy.folder)));
    return true;
  }

  /**
   * "changed": written meanwhile. "retry": locked, or the database is busy. Anything else that stops it is a refusal.
   * After "new" or "same", Acta has the file as it is.
   */
  #saveBack(copy: Pick<Copy, "file" | "folder" | "attachmentId" | "uuid">): Saved {
    const { file, folder, attachmentId: id } = copy;
    try {
      const before = stampOf(file);
      if (before === null) {
        // What it was saved as may be beside it.
        if (isEmpty(folder)) return "same";
        throw new ActaError("file_missing", "the copy is no longer in its folder");
      }
      if (!this.#isStored(copy)) throw new ActaError("not_found", "the file is no longer in Acta");
      const { size } = fs.statSync(file);
      if (size > MAX_FILE_BYTES) throw new ActaError("too_large", "the file is too large", { size });
      const bytes = fs.readFileSync(file);
      if (stampOf(file) !== before) return "changed";
      const { hash } = files.stage(this.#store, bytes);
      const saved = files.replaceContent(this.#store, { id, hash }, "human") ? "new" : "same";
      return stampOf(file) === before ? saved : "changed";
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

/** Nothing was left there, or it is gone. */
const isEmpty = (folder: string) => !fs.existsSync(folder) || attempt(() => fs.readdirSync(folder))?.length === 0;
const isFile = (file: string) => attempt(() => fs.statSync(file).isFile()) ?? false;

/** A file, not an app's own, that is in the folder of a copy or under it. */
function leftBeside(folder: string, copy: string): string | null {
  for (const one of attempt(() => fs.readdirSync(folder, { withFileTypes: true })) ?? []) {
    const file = path.join(folder, one.name);
    if (file === copy || LEFT_BY_APPS.test(one.name)) continue;
    if (one.isDirectory()) {
      const under = leftBeside(file, copy);
      if (under) return under;
    } else if (one.isFile() && (attempt(() => fs.statSync(file).size) ?? 1) > 0) return one.name;
  }
  return null;
}

/** Null when it is larger than any file in Acta. */
const hashOfFile = (file: string) => (fs.statSync(file).size > MAX_FILE_BYTES ? null : hashOf(fs.readFileSync(file)));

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
    setAttribute(path.dirname(file), "-w", "com.apple.quarantine", `0081;${seconds};Acta;`);
  }
}

/** What `tmutil addexclusion` writes: "com.apple.backupd" as a binary property list. */
const EXCLUDED = `62706c6973743030${"5f1011"}${Buffer.from("com.apple.backupd").toString("hex")}08${"0000000000000101"}${"0000000000000001"}${"0000000000000000"}${"000000000000001c"}`;

/** The copies are never in a Time Machine backup. */
function excludeFromBackup(root: string): void {
  if (process.platform === "darwin") {
    setAttribute(root, "-wx", "com.apple.metadata:com_apple_backup_excludeItem", EXCLUDED);
  }
}

/** On a folder and what it holds, named by none of the arguments. Before the other app opens anything there. */
function setAttribute(folder: string, how: string, name: string, value: string): void {
  attempt(() =>
    execFileSync("/usr/bin/xattr", [how, "-r", name, value, "."], { cwd: folder, stdio: "ignore", timeout: 5_000 }),
  );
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
