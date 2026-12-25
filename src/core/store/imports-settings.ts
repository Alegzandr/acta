/**
 * The undo of an import and its restore, with what they do to Claude Code's
 * settings file in the linked folder (ADR 0020, 5). The records change in one
 * transaction and the file follows it, since a file cannot roll back. What
 * fails there stays in the ledger, and is tried again when Acta syncs it.
 */
import { isDeepStrictEqual } from "node:util";
import { applySettings, removal, removeSettings } from "../claude/settings.ts";
import { invalid } from "../error.ts";
import type { Author, TrashRef } from "../model.ts";
import { importRecord, setImportSettings } from "./imports.ts";
import { blockedReason, type UndoPreview, undoPlan, undoRows } from "./imports-undo.ts";
import type { Store } from "./store.ts";
import { type RestoredMany, restoreMany } from "./trash.ts";

/** What undoing an import would do now, or why it cannot be undone. */
export async function undoPreview(store: Store, id: number): Promise<UndoPreview> {
  const { preview } = undoPlan(store, id);
  const { link } = preview;
  if (!link) return preview;
  if (!link.shared) {
    try {
      const { removed, kept } = await removal(store, link.path, importRecord(store, id).settings);
      link.settings = removed.length;
      link.settingsKept = kept.length;
    } catch {
      link.unreachable = true;
    }
  }
  // Unlinked by the person before, and nothing of it is left.
  return !link.unlinked && link.settings === 0 ? { ...preview, link: null } : preview;
}

export type UndoOutcome =
  /** `settingsLeft`: the folder's settings file could not be written, so it keeps Acta's entries. */
  | { undone: true; settingsLeft: boolean }
  /** Nothing was done: the numbers are not the expected ones any more. */
  | { undone: false; preview: UndoPreview };

/** Undoes an import after a snapshot, if it still does what `expected` says. */
export async function undoImport(
  store: Store,
  { id, expected }: { id: number; expected: UndoPreview },
  author: Author,
): Promise<UndoOutcome> {
  const preview = await undoPreview(store, id);
  if (!isDeepStrictEqual(preview, expected)) return { undone: false, preview };
  if (preview.blocked) throw invalid(blockedReason(id, preview.blocked));
  // Of the kind of a restore: the snapshot from before the import is of the
  // other kind, of which only the newest is kept.
  store.snapshot("restore");
  if (!undoRows(store, id, expected, author)) return { undone: false, preview: await undoPreview(store, id) };
  const { link } = expected;
  let settingsLeft = false;
  if (link && !link.shared) {
    settingsLeft = await removeSettings(store, link.path).then(
      ({ kept }) => kept > 0,
      () => true,
    );
  }
  return { undone: true, settingsLeft };
}

/** `restoreMany`, then auto memory off again in the folders of the imports that came back. */
export async function restoreRows(store: Store, records: readonly TrashRef[], author: Author): Promise<RestoredMany> {
  const done = restoreMany(store, records, author);
  for (const back of done.imports) {
    if (back.memoryOffIn === null) continue;
    try {
      const { added, tracked } = await applySettings(store, back.memoryOffIn, { autoMemoryOff: true });
      back.settingsLeft = tracked;
      setImportSettings(store, back.importId, added);
    } catch {
      back.settingsLeft = true;
      setImportSettings(store, back.importId, []);
    }
  }
  return done;
}
