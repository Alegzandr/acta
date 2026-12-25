/** Which step of the vault's dialog comes next (components-vault.md 5): no React and no call. */
import type { ForeignKey, VaultInfo } from "../../core/vault/model.ts";
import type { ExportPreview, SourceFile } from "../../shared/vault.ts";

/** What opens the entries of a backup of another vault. */
export type ForeignWith = keyof ForeignKey["opensWith"];

export type Step =
  /** Windows Hello has no PIN yet. */
  | { name: "pin" }
  | { name: "intro" }
  /** The 24 words: for a new vault, in place of others, or the first of a vault that has none. */
  | { name: "words"; why: "create" | "replace" | "make" }
  | { name: "replace" }
  | { name: "create" }
  | { name: "hello_failed" }
  | { name: "recovery"; why: "reset" | "not_set" | "plain" }
  | { name: "master" }
  /** `fresh`: the vault came with an import. */
  | { name: "hello_setup"; fresh: boolean }
  | { name: "master_setup" }
  | { name: "change" }
  | { name: "foreign" }
  | { name: "damaged" }
  /** What another password manager exported. */
  | { name: "import"; found: ExportPreview }
  | { name: "imported"; entries: number; source: SourceFile };

/** How the vault is unlocked here; "hello" needs no dialog. */
export function unlockStep(info: VaultInfo, windowsHello: boolean): Step | "hello" {
  if (windowsHello && info.hello) return "hello";
  if (windowsHello) {
    if (info.recoveryMadeAt !== null) return { name: "recovery", why: "not_set" };
    return info.passwordChangedAt === null ? { name: "damaged" } : { name: "master" };
  }
  if (info.passwordChangedAt !== null) return { name: "master" };
  return info.recoveryMadeAt === null ? { name: "damaged" } : { name: "recovery", why: "plain" };
}

/** What Windows Hello's key being gone leaves. */
export const withoutHello = (info: VaultInfo): Step =>
  info.recoveryMadeAt !== null
    ? { name: "recovery", why: "reset" }
    : info.passwordChangedAt !== null
      ? { name: "master" }
      : { name: "damaged" };

/**
 * What an unlock leaves to do: this computer's own way in when it is missing
 * or was `reset`, then the entries that came with backups.
 */
export function stepAfterUnlock(
  info: VaultInfo,
  foreign: ForeignKey[],
  windowsHello: boolean,
  { reset = false, fresh = false } = {},
): Step | null {
  if (windowsHello) {
    if (info.recoveryMadeAt === null) return { name: "words", why: "make" };
    if (!info.hello || reset) return { name: "hello_setup", fresh };
  } else if (info.passwordChangedAt === null) return { name: "master_setup" };
  return foreign.length > 0 ? { name: "foreign" } : null;
}

/** Asked first, then the other key that is offered: that vault's own. */
export function foreignWith({ opensWith }: ForeignKey): ForeignWith {
  return opensWith.passphrase ? "passphrase" : opensWith.recovery ? "recovery" : "password";
}
export function otherForeign({ opensWith }: ForeignKey, now: ForeignWith): ForeignWith | null {
  if (now === "passphrase" && opensWith.recovery) return "recovery";
  return now !== "password" && opensWith.password ? "password" : null;
}
