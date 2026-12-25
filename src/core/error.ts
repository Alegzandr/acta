/**
 * Errors of the core. Messages name records by short id and never quote user
 * text or key material, so they are safe to log and to show to an agent.
 */
export type ErrorCode =
  | "not_found"
  | "invalid"
  | "stale_revision"
  | "parent_deleted"
  | "contact_in_use"
  | "out_of_scope"
  | "read_only"
  | "key_missing"
  | "key_wrong"
  | "key_store"
  | "migration_failed"
  | "legacy_busy"
  | "git"
  | "disk"
  | "passphrase_too_short"
  | "damaged"
  | "format_too_new"
  | "format_too_old"
  | "too_large"
  | "too_many_files"
  | "file_gone"
  | "file_missing"
  | "copy_changed"
  | "left_beside"
  | "runs_as_program"
  | VaultErrorCode;

export type VaultErrorCode =
  | "vault_exists"
  | "vault_missing"
  | "vault_locked"
  /** The key record cannot be read: no password will open it. */
  | "vault_damaged"
  | "wrong_password"
  | "wrong_recovery_key"
  | "wrong_passphrase"
  | "no_password"
  | "no_recovery_key"
  | "no_hello"
  | "wrong_hello"
  /** The entry waits for the key of the backup it came with. */
  | "from_backup"
  | "secret_damaged";

export class ActaError extends Error {
  readonly code: ErrorCode;
  readonly data: Readonly<Record<string, string | number | null>>;

  constructor(
    code: ErrorCode,
    message: string,
    data: Record<string, string | number | null> = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ActaError";
    this.code = code;
    this.data = data;
  }
}

export const notFound = (what: string) => new ActaError("not_found", `${what} not found`);
export const invalid = (why: string) => new ActaError("invalid", why);

/** What `read` gives, or null when the record is not there. */
export function ifThere<T>(read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    if (error instanceof ActaError && error.code === "not_found") return null;
    throw error;
  }
}

const VAULT_ERRORS: Record<VaultErrorCode, string> = {
  vault_exists: "there is already a vault",
  vault_missing: "there is no vault yet",
  vault_locked: "the vault is locked",
  vault_damaged: "the vault's key record is damaged",
  wrong_password: "wrong master password",
  wrong_recovery_key: "this recovery key does not open the vault",
  wrong_passphrase: "wrong passphrase",
  no_password: "the vault has no master password",
  no_recovery_key: "the vault has no recovery key",
  no_hello: "Windows Hello does not open this vault",
  wrong_hello: "Windows Hello no longer opens this vault",
  from_backup: "the entry waits for the key of the backup it came with",
  secret_damaged: "the sealed value is damaged",
};
export const vaultError = (code: VaultErrorCode) => new ActaError(code, VAULT_ERRORS[code]);

/** Refuses a value that did not come from `allowed`: the page and agents send plain text. */
export function oneOf<T extends string>(field: string, value: T, allowed: readonly T[]): T {
  if (!allowed.includes(value)) throw invalid(`${field} must be one of ${allowed.join(", ")}`);
  return value;
}

/** An error as it crosses a process boundary. */
export interface WireError {
  code: ErrorCode | "internal";
  message: string;
  data: Readonly<Record<string, string | number | null>>;
}

export function toWire(error: unknown): WireError {
  if (error instanceof ActaError) {
    return { code: error.code, message: error.message, data: error.data };
  }
  // An unexpected error may quote a path or a value: only its kind crosses.
  const kind = error instanceof Error && "code" in error ? String(error.code) : "unexpected";
  return { code: "internal", message: `internal error (${kind})`, data: {} };
}
