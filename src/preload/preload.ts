import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "../shared/ipc.ts";

function subscribe<T extends unknown[]>(channel: string, listener: (...values: T) => void): () => void {
  const forward = (_event: unknown, ...values: unknown[]) => listener(...(values as T));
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
  zoom: () => ipcRenderer.invoke("zoom"),
  onZoom: (listener) => subscribe("zoom", listener),
  sessions: {
    state: () => ipcRenderer.invoke("sessions.state"),
    onChanged: (listener) => subscribe("sessions", listener),
    onData: (listener) => subscribe("sessions.data", listener),
    start: (page, prompt) => ipcRenderer.invoke("sessions.start", page, prompt),
    restart: (key, prompt) => ipcRenderer.invoke("sessions.restart", key, prompt),
    end: (key) => ipcRenderer.invoke("sessions.end", key),
    close: (key) => ipcRenderer.invoke("sessions.close", key),
    chooseFolder: (key, save) => ipcRenderer.invoke("sessions.chooseFolder", key, save),
    locate: (key) => ipcRenderer.invoke("sessions.locate", key),
    dismissSkipped: () => ipcRenderer.invoke("sessions.dismissSkipped"),
    open: (key, run, size) => ipcRenderer.send("sessions.open", key, run, size),
    resize: (key, size) => ipcRenderer.send("sessions.resize", key, size),
    input: (key, text) => ipcRenderer.send("sessions.input", key, text),
    drawn: (key, run, length) => ipcRenderer.send("sessions.drawn", key, run, length),
  },
  paste: (plain) => ipcRenderer.invoke("paste", plain),
  edit: (action) => ipcRenderer.invoke("edit", action),
  setMenus: (menus) => ipcRenderer.invoke("menus", menus),
  onMenu: (listener) => subscribe("menu", listener),
  copyText: (text) => ipcRenderer.invoke("copyText", text),
  openLink: (url) => ipcRenderer.invoke("openLink", url),
  openFile: (folder, path) => ipcRenderer.invoke("openFile", folder, path),
  showFile: (folder, path) => ipcRenderer.invoke("showFile", folder, path),
  openInVsCode: (folder) => ipcRenderer.invoke("openInVsCode", folder),
};

contextBridge.exposeInMainWorld("acta", bridge);
