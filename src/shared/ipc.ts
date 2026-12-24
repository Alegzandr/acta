/** What the preload exposes to the renderer as `window.acta`. */
import type { Api, ApiName } from "../core/api.ts";
import type { WireError } from "../core/error.ts";
import type { Preferences } from "./preferences.ts";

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
  setPreferences(patch: Partial<Preferences>): Promise<Preferences>;
  /** Opens a web or e-mail address outside Acta; anything else is ignored. */
  openLink(url: string): Promise<void>;
  /** Puts a text on the clipboard. */
  copyText(text: string): Promise<void>;
  /** Pastes where the focus is, as the keys would: a page may not read the clipboard by itself. */
  paste(plain: boolean): Promise<void>;
  /** The data changed, here or in another process. Returns the unsubscribe. */
  onChanged(listener: () => void): () => void;
  onPreferences(listener: (preferences: Preferences) => void): () => void;
}
