/** The section Settings opens at, when something elsewhere leads to one. */
import { store } from "../store.ts";

export type SettingsSectionId = "appearance" | "voice" | "vault";
export const settingsSection = store<SettingsSectionId | null>(null);
