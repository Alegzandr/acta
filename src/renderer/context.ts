import { createContext, useContext } from "react";
import type { Translate } from "../shared/i18n/index.ts";
import type { AppInfo } from "../shared/ipc.ts";
import type { Preferences } from "../shared/preferences.ts";
import type { Route } from "../shared/route.ts";

export interface AppContext {
  info: AppInfo;
  preferences: Preferences;
  setPreferences(patch: Partial<Preferences> | ((shown: Preferences) => Partial<Preferences>)): void;
  t: Translate;
  /** The page of the focused group. */
  route: Route | null;
  /** In its tab when it is open already, else in the active one or, with `newTab`, in one of its own. */
  go(route: Route, options?: { newTab?: boolean }): void;
  /** One line at the foot of the window: what was done, or why it was not. */
  toast(text: string, more?: "error" | ToastAction): void;
}

export interface ToastAction {
  label: string;
  run(): void;
}

export const Context = createContext<AppContext | null>(null);

export function useApp(): AppContext {
  const value = useContext(Context);
  if (!value) throw new Error("outside the app");
  return value;
}
