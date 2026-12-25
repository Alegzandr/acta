/** Mounted once. Loaded when an import is first undone. */
import { lazy, Suspense } from "react";
import { undoDialog } from "./state.ts";

const UndoImport = lazy(() => import("./undo-dialog.tsx"));

export function ImportsLayer() {
  const id = undoDialog.use();
  return (
    id !== null && (
      <Suspense>
        <UndoImport key={id} id={id} />
      </Suspense>
    )
  );
}
