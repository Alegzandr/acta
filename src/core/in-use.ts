/** Whether another process works on the data: its files are not moved from under it. */
import fs from "node:fs";
import path from "node:path";
import { connect } from "./db.ts";
import type { Key } from "./keys.ts";
import { PRESENCE_FILE, STALE_MS } from "./presence.ts";

export const codeOf = (error: unknown) => String((error as { code?: string } | null)?.code ?? "");
export const isBusy = (error: unknown) => /^(SQLITE_BUSY|SQLITE_LOCKED|EBUSY|EPERM|EACCES)/.test(codeOf(error));

/** True while another connection, of any process, has `file` open, as far as damage lets one see. */
export function isOpen(file: string, key: Key): boolean {
  try {
    const db = connect(file, key, { alone: true });
    try {
      db.exec("BEGIN EXCLUSIVE; COMMIT");
      return false;
    } finally {
      db.close();
    }
  } catch (error) {
    return isBusy(error);
  }
}

export function sessionLive(dir: string, key: Key): boolean {
  const file = path.join(dir, PRESENCE_FILE);
  if (!fs.existsSync(file)) return false;
  try {
    const db = connect(file, key, { readonly: true });
    try {
      const sql = "SELECT 1 FROM sessions WHERE state <> 'ended' AND alive_at > ?";
      return db.prepare(sql).get(Date.now() - STALE_MS) !== undefined;
    } finally {
      db.close();
    }
  } catch (error) {
    if (isBusy(error)) throw error;
    return false;
  }
}
