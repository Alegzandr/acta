/** Why the disk refused, said after "Could not read plan.md." in the user's language. */
import type { WireError } from "../core/error.ts";
import type { Key, Translate } from "../shared/i18n/index.ts";

const KNOWN: Partial<Record<string, Key>> = {
  ENOENT: "disk.missing",
  EACCES: "disk.denied",
  EPERM: "disk.denied",
  EBUSY: "disk.in_use",
  ENOSPC: "disk.full",
  EROFS: "disk.read_only",
};

/** `kind` is the system's name for the error: one without words here is shown as it is. */
export function diskReason(t: Translate, kind: string): string {
  const known = KNOWN[kind];
  return known ? t(known) : kind;
}

/** Git's own words are kept; those of the core are for agents. */
export function readReason(t: Translate, { code, message, data }: WireError): string {
  if (code === "disk") return diskReason(t, String(data.problem ?? ""));
  return code === "git" ? message : "";
}

/** A change was not written: when the disk is full, that is what helps. */
export const saveError = (t: Translate, { code, message }: WireError): string =>
  t(code === "internal" && message.includes("SQLITE_FULL") ? "error.save_full" : "error.save");
