/** Where Acta keeps its data, its log and its preferences: found once, before anything else, and shared. */
import { app } from "electron";
import { baseDirsFromEnv, currentOs, dataDir, logFile } from "../core/paths.ts";
import { startLog } from "./log.ts";
import { PreferencesFile } from "./preferences.ts";

export const base = baseDirsFromEnv();
export const dir = dataDir(currentOs, base);
startLog(logFile(currentOs, base), app.getVersion());
export const preferences = new PreferencesFile(dir);
