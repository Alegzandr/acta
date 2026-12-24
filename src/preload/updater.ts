import { contextBridge, ipcRenderer } from "electron";
import type { UpdaterBridge, UpdaterView } from "../shared/updater.ts";

const bridge: UpdaterBridge = {
  onView: (listener) => void ipcRenderer.on("updater", (_event, view: UpdaterView) => listener(view)),
};
contextBridge.exposeInMainWorld("updater", bridge);
