/** Mounted once. Loaded when one is first opened. */
import { lazy, Suspense } from "react";
import { exchangeDialog } from "./state.ts";

const ExchangeDialog = lazy(() => import("./dialogs.tsx"));

export function ExchangeLayer() {
  const open = exchangeDialog.use();
  return (
    open && (
      <Suspense>
        <ExchangeDialog asked={open} />
      </Suspense>
    )
  );
}
