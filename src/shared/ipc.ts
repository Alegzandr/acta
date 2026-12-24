/** What the preload exposes to the renderer as `window.acta`. */
import type { Api, ApiName } from "../core/api.ts";
import type { WireError } from "../core/error.ts";
import type { VaultActionName, VaultApi } from "../main/vault/actions.ts";
import type { Preferences } from "./preferences.ts";
import type { PageId, Sessions, Size } from "./sessions.ts";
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
  sessions: SessionsBridge;
  /** Opens a web or e-mail address outside Acta, just after a key or a click; anything else is ignored. */
  openLink(url: string): Promise<void>;
  /** Puts a text on the clipboard. */
  copyText(text: string): Promise<void>;
  /** Pastes where the focus is, just after a key or a click: a page may not read the clipboard by itself. */
  paste(plain: boolean): Promise<void>;
}

/** Claude Code in Acta's terminal. `key` names an instance, `run` one of its starts. */
export interface SessionsBridge {
  state(): Promise<Sessions>;
  onChanged(listener: (sessions: Sessions) => void): () => void;
  onData(listener: (key: string, run: number, text: string) => void): () => void;
  /** The new instance's key; null at the limit. */
  start(page: PageId, prompt?: string): Promise<string | null>;
  restart(key: string, prompt?: string): Promise<void>;
  end(key: string): Promise<void>;
  close(key: string): Promise<void>;
  chooseFolder(key: string, save: boolean): Promise<void>;
  locate(key: string): Promise<void>;
  dismissSkipped(): Promise<void>;
  open(key: string, run: number, size: Size): void;
  resize(key: string, size: Size): void;
  input(key: string, text: string): void;
  /** `length` characters of its output were drawn. */
  drawn(key: string, run: number, length: number): void;
}
