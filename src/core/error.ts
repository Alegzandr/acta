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
  | "wrong_passphrase"
  | "passphrase_too_short"
  | "damaged"
  | "format_too_new"
  | "format_too_old"
  | "too_large"
  | "too_many_files"
  | "file_gone";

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
