import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../shared/ipc.ts";

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const forward = (_event: unknown, value: T) => listener(value);
  ipcRenderer.on(channel, forward);
  return () => ipcRenderer.removeListener(channel, forward);
}

const bridge: Bridge = {
  info: () => ipcRenderer.invoke("info"),
  call: (name, args) => ipcRenderer.invoke("call", name, args),
  vault: (name, args) => ipcRenderer.invoke("vault", name, args),
  onVault: (listener) => subscribe("vault", listener),
  setPreferences: (patch) => ipcRenderer.invoke("preferences", patch),
  onChanged: (listener) => subscribe("changed", listener),
  onPreferences: (listener) => subscribe("preferences", listener),
};

contextBridge.exposeInMainWorld("acta", bridge);
