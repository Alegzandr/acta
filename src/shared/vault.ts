/** What the main process tells the page of the vault: never a key, and a value only when it is revealed. */
import type { FillField } from "../core/vault/broker.ts";
import type { ImportFormat } from "../core/vault/import.ts";
import type { SecretField, VaultUse } from "../core/vault/model.ts";
import type { Provider } from "./providers.ts";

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

/** What an agent asks to do with an entry, as the person reads it. Never a value. */
export type VaultWish = SignInWish | HttpWish | RunWish;
export interface SignInWish {
  use: "sign_in";
  site: string;
  browser: number;
  /** All that one answer covers. */
  fields: FillField[];
  /** This one field, once: its session cannot be told from another. */
  once: boolean;
}
export interface HttpWish {
  use: "http";
  method: string;
  host: string;
  /** All of it as the agent wrote it: `{{V-12.password}}` stands where a value goes. A long body is cut. */
  text: string;
  /** Where the values go. */
  where: { headers: string[]; query: boolean; body: boolean };
  /** The entry is the client's identity. */
  certificate?: boolean;
}
export interface RunWish {
  use: "run";
  /** All of it: the person approves what they can read. */
  command: string;
  folder: string;
  /** What the command's environment receives. */
  gives: { map: { variable: string; field: string }[] } | { database: string[] } | { all: string[] };
}

/** Which session it is, as far as Acta knows. */
export interface VaultAsker {
  agent: Provider;
  /** Its page. Null when there is none in Acta. */
  page: string | null;
  /** Its number there, "Claude 2". */
  instance: number | null;
}

/** An agent waits for the person to answer. */
export interface VaultAsk extends VaultAsker {
  id: number;
  entry: number;
  title: string;
  wish: VaultWish;
  /** "Allow for this session" is offered. */
  forSession: boolean;
  /** When the agent stops waiting. */
  until: number;
  /** Nobody answered in time: it was told no. */
  late: boolean;
}

/** What a session may do without asking again. */
export interface VaultAllowance extends VaultAsker {
  id: number;
  entry: number;
  use: VaultUse;
}

export interface VaultAsks {
  /** The oldest first. */
  asks: VaultAsk[];
  allowed: VaultAllowance[];
}

export const VAULT_ANSWERS = ["allow", "allow_session", "deny"] as const;
export type VaultAnswer = (typeof VAULT_ANSWERS)[number];

/** The first press of a bar that just came is not an answer to it. */
export const ANSWER_GUARD_MS = 600;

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

/** What another password manager exported. `format` is null for a file that is no such thing. */
export type ExportPreview =
  { name: string; format: null } | { name: string; format: ImportFormat; entries: number; skipped: number };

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
