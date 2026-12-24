/** The vault as the main process tells it, and the calls to it. */
import { useSyncExternalStore } from "react";
import type { VaultActionName, VaultApi } from "../../main/vault/actions.ts";
import type { VaultState } from "../../shared/vault.ts";

let state: VaultState = {
  unlocked: false,
  locksAt: null,
  copied: null,
  clearFailed: false,
  windowsHello: false,
  imported: null,
};
const listeners = new Set<() => void>();

function set(next: VaultState): void {
  state = next;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const vaultCall = <N extends VaultActionName>(name: N, args: Parameters<VaultApi[N]>[0]) =>
  window.acta.vault(name, args);

window.acta.onVault(set);
void vaultCall("state", null).then((result) => "ok" in result && set(result.ok));

export const vaultState = () => state;
export const useVault = (): VaultState => useSyncExternalStore(subscribe, vaultState);
