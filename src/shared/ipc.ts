/** What the preload exposes to the renderer as `window.acta`. */
import type { Api, ApiName } from "../core/api.ts";
import type { WireError } from "../core/error.ts";
import type { VaultActionName, VaultApi } from "../main/vault/actions.ts";
import type { Preferences } from "./preferences.ts";
import type { VaultState } from "./vault.ts";

export interface AppInfo {
  version: string;
  platform: NodeJS.Platform;
  preferences: Preferences;
  /** Set when the database could not be opened: the recovery screen. */
  openError: WireError | null;
}

export type Result<T> = { ok: T } | { error: WireError };

export interface Bridge {
  info(): Promise<AppInfo>;
  call<N extends ApiName>(name: N, args: Parameters<Api[N]>[1]): Promise<Result<ReturnType<Api[N]>>>;
  /** The vault's secrets go through here and nowhere else (main/vault/actions.ts). */
  vault<N extends VaultActionName>(
    name: N,
    args: Parameters<VaultApi[N]>[0],
  ): Promise<Result<Awaited<ReturnType<VaultApi[N]>>>>;
  onVault(listener: (state: VaultState) => void): () => void;
  setPreferences(patch: Partial<Preferences>): Promise<Preferences>;
  /** The data changed, here or in another process. Returns the unsubscribe. */
  onChanged(listener: () => void): () => void;
  onPreferences(listener: (preferences: Preferences) => void): () => void;
}
