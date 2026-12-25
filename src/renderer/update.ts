/** A new version that finished downloading while Acta runs: the next start applies it (docs/decisions/0004). */
import type { AppContext } from "./context.ts";
import { store } from "./store.ts";

export const updateReady = store(false);
window.acta.update.onReady(() => updateReady.set(true));
void window.acta.update.ready().then((ready) => ready && updateReady.set(true));

export async function restartToUpdate({ t, toast }: AppContext): Promise<void> {
  const installing = await window.acta.update.restart();
  if (installing) toast(t("restart.installing", { name: installing }), "error");
}
