/** Where an import is shown, and which one is being undone, over whatever page is shown. */
import { refId, type TrashRef } from "../../core/model.ts";
import type { AppContext } from "../context.ts";
import { presetView } from "../record/views.ts";
import { store } from "../store.ts";

export const undoDialog = store<number | null>(null);

export interface ImportsView {
  /** "auto": this project when it has one, until the person chooses. */
  scope: "auto" | "project" | "all";
  chosen: number | null;
}
export const IMPORTS_VIEW = "imports";

/** The Imports page, on those of the project worked on. */
export function openImports({ go }: Pick<AppContext, "go">): void {
  presetView<ImportsView>(IMPORTS_VIEW, { scope: "auto", chosen: null });
  go({ page: "imports" });
}

/** The Imports page, on this one. */
export function openImport({ go }: Pick<AppContext, "go">, id: number): void {
  presetView<ImportsView>(IMPORTS_VIEW, { scope: "all", chosen: id });
  go({ page: "imports" });
}

/** The row the Trash page chooses once it lists it. */
export const wantedInTrash = store<string | null>(null);

export function showInTrash({ go }: Pick<AppContext, "go">, record: TrashRef): void {
  wantedInTrash.set(refId(record));
  go({ page: "trash" });
}
