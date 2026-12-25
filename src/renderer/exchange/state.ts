/** Which of these dialogs is open, whatever page is shown. */
import type { WireError } from "../../core/error.ts";
import type { Owner } from "../../core/model.ts";
import { store } from "../store.ts";

export type Asked =
  | { kind: "backup" }
  /** `record`: the row of the tree it was asked on. */
  | { kind: "handover"; record?: Owner }
  /** A project for its client; without it, the one in front. */
  | { kind: "client"; projectId?: number }
  | { kind: "import"; name: string; refused: WireError | null }
  | { kind: "snapshots" }
  | { kind: "eraseSnapshots" }
  | { kind: "reset" };

export const exchangeDialog = store<Asked | null>(null);

/** Asks for a file, refuses one that is not a backup, then opens the dialog. */
export async function startImport(): Promise<void> {
  const chosen = await window.acta.exchange.chooseImport();
  if (chosen) exchangeDialog.set({ kind: "import", ...chosen });
}
