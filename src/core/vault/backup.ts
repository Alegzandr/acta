/**
 * The vault's key in a backup made while the vault was unlocked (ADR 0018,
 * "Backups open with the backup passphrase alone"): wrapped once more, under
 * the backup's own passphrase, in the file only.
 */
import type { XVault, XVaultKey } from "../exchange/format.ts";
import type { ImportReport } from "../exchange/place.ts";
import type { Store } from "../store/store.ts";
import { vaultUuid } from "../store/vault.ts";
import { BACKUP_WRAP, fromBase64, stillWaiting } from "../store/vault-exchange.ts";
import { newUuid } from "../time.ts";
import { unseal, unwrap } from "./crypto.ts";
import { isSecretField } from "./model.ts";
import type { UnlockedVault } from "./unlocked.ts";

/**
 * The record that lets the passphrase alone open the vault on another
 * computer. Made when the backup is asked for, so the key is not held while
 * the person chooses where to save it. Add it to the file's `vault.keys`, if
 * the file's vault is still this one.
 */
export async function backupWrap(vault: UnlockedVault, passphrase: Buffer): Promise<XVaultKey> {
  const wrap = (await vault.wrapForBackup(passphrase)).toString("base64");
  return { uuid: newUuid(), key_id: vault.uuid, kind: BACKUP_WRAP, wrap, created_at: Date.now(), imported_at: null };
}

/** The key of a backup's vault, held between the preview of an import and what it does. Its holder wipes it. */
export interface BackupKey {
  uuid: string;
  key: Buffer;
}

/**
 * Opens it with the backup's passphrase. Null for a backup made while its
 * vault was locked, whose entries then wait. Acta writes one such wrap, so
 * one is tried: a file cannot ask for hours of scrypt.
 */
export async function openBackupKey(vault: XVault, passphrase: Buffer): Promise<BackupKey | null> {
  const wrapped = vault.keys.find(({ kind, key_id }) => kind === BACKUP_WRAP && key_id === vault.uuid);
  if (!wrapped) return null;
  let key: Buffer;
  try {
    key = await unwrap(fromBase64(wrapped.wrap), passphrase);
  } catch {
    return null;
  }
  // One that opens none of the values it should is not this vault's: adopting
  // it would seal new values under a key that nothing else opens.
  const own = vault.entries.flatMap(({ uuid, secrets }) =>
    secrets.filter((s) => s.key_id === vault.uuid).map((s) => ({ uuid, ...s })),
  );
  const fits = own.some(({ uuid, field, sealed }) => {
    const plain = isSecretField(field) ? unseal(key, uuid, field, Buffer.from(sealed, "base64")) : null;
    plain?.fill(0);
    return plain !== null;
  });
  // A key of zeros is one that was wiped, never one that was made.
  if (fits || (own.length === 0 && key.some((byte) => byte !== 0))) return { uuid: vault.uuid, key };
  key.fill(0);
  return null;
}

/**
 * Seals the entries of another vault again under the one unlocked here, in the
 * import's own `write`, right after the merge. True when it did; otherwise the
 * key is for the unlock that follows (`UnlockedVault.reseal`).
 */
export function resealImported(
  store: Store,
  file: XVault,
  backup: BackupKey,
  current: UnlockedVault | null,
  report: ImportReport,
): boolean {
  if (report.vault.kind !== "other" || !current || current.locked) return false;
  // Another vault took its place since it was unlocked.
  if (vaultUuid(store) !== current.uuid) return false;
  current.reseal(store, backup.uuid, backup.key);
  // What did not open, or belongs to a third vault, still waits.
  report.vault = { kind: "other", waiting: stillWaiting(store, file) };
  return true;
}
