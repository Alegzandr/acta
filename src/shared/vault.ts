/** What the main process tells the page of the vault: never a key, and a value only when it is revealed. */
import type { SecretField } from "../core/vault/model.ts";

export interface VaultState {
  unlocked: boolean;
  /** Null while locked, or when it locks only as Acta quits. */
  locksAt: number | null;
  /** The value on the clipboard, and when it goes. */
  copied: { id: number; field: SecretField; until: number } | null;
  /** The clipboard could not be emptied. */
  clearFailed: boolean;
  /** Windows Hello unlocks the vault here, not a master password. */
  windowsHello: boolean;
  /** What an import left to do: set up the vault it brought, or open the entries it brought. */
  imported: "adopted" | "waiting" | null;
}

/** Why Windows Hello did not sign. */
export type HelloRefusal = "cancelled" | "no_key" | "failed";

export interface Revealed {
  text: string;
  /** Of a one-time code. */
  secondsLeft: number | null;
}

export interface EnvPreview {
  variables: { name: string; length: number; replaces: boolean }[];
  /** Lines that are no variable, by number. */
  skipped: number[];
  /** Names an entry keeps for its own fields. */
  reserved: string[];
  tooMany: boolean;
  /** The file it was read from, which still holds every value. */
  source?: SourceFile;
}

/** Why a file the person picked was not taken in. */
export type FileProblem =
  | { problem: "too_large" }
  /** It holds no private key. */
  | { problem: "no_key" }
  | { problem: "unreadable"; reason: string }
  /** It waits for the password that locks it. */
  | { problem: "needs_password" | "wrong_password"; name: string };

/** A file on the disk that was read. The token names it to the main process, which alone has its path. */
export interface SourceFile {
  name: string;
  token: number;
}

export interface FileKept {
  /** The file when what it still says on the disk lets one in. */
  source: SourceFile | null;
}
export interface KeyKept extends FileKept {
  /** A passphrase locks it. */
  locked: boolean;
}

export const LOCK_AFTER = ["5m", "15m", "30m", "1h", "2h", "4h", "8h", "quit"] as const;
export type LockAfter = (typeof LOCK_AFTER)[number];

export function lockAfterMs(after: LockAfter): number | null {
  if (after === "quit") return null;
  return Number.parseInt(after, 10) * (after.endsWith("m") ? 60_000 : 3_600_000);
}
