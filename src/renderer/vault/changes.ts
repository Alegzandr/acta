/** Every write to an entry from its pages, with what undoes it. */
import type { ContactLevel } from "../../core/model.ts";
import type { VaultAccess, VaultEntry } from "../../core/vault/model.ts";
import type { Result } from "../../shared/ipc.ts";
import { act } from "../act.ts";
import type { AppContext } from "../context.ts";
import { call } from "../data.ts";
import { accessChange, deleted, vaultChange } from "../steps.ts";
import { pushUndo } from "../undo.ts";

type Written = Pick<VaultEntry, "id" | "level">;

/**
 * What the entry holds is named before and after `write`, which may wait for
 * the person: an undo gives back the sealed values without the vault's key.
 */
export async function edit<T>(
  { id, level }: Written,
  write: () => Promise<Result<T>>,
  /** Null for a change undone from every project. */
  projectId = level.projectId,
): Promise<Result<T>> {
  // Both are sent at once, and answered in order: the page may be on its way out, and only what is sent is kept.
  const asked = call("vault.stateOf", { id });
  const result = await write();
  const before = await asked;
  if (!("ok" in result && "ok" in before)) return result;
  const after = await call("vault.stateOf", { id });
  if ("ok" in after && after.ok !== before.ok) pushUndo(vaultChange(projectId, id, before.ok, after.ok));
  return result;
}

/** Undone, what a session was allowed does not come back: it asks again. */
export async function changeAccess(
  { id, level, access: before }: Pick<VaultEntry, "id" | "level" | "access">,
  access: VaultAccess,
): Promise<Result<boolean>> {
  const result = await call("vault.setAccess", { id, access });
  if (!("ok" in result) || !result.ok) return result;
  const after = await call("vault.entry", { id });
  if ("ok" in after) pushUndo(accessChange(level.projectId, id, before, after.ok.access));
  return result;
}

export const moveEntry = (entry: Written, level: ContactLevel) =>
  edit(entry, () => call("vault.move", { id: entry.id, level }), null);

export async function deleteEntry(app: AppContext, { id, level }: Written): Promise<boolean> {
  const record = { kind: "vaultEntry" as const, id };
  const result = await act(app, "trash.delete", record, {
    change: () => deleted(level.projectId, record),
    done: () => app.t("vault.deleted"),
  });
  return "ok" in result;
}
