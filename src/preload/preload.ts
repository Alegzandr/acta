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
  files: {
    copies: () => ipcRenderer.invoke("files.copies"),
    onCopies: (listener) => subscribe("files.copies", listener),
    onCopyEvent: (listener) => subscribe("files.event", listener),
    open: (id) => ipcRenderer.invoke("files.open", id),
    done: (key) => ipcRenderer.invoke("files.done", key),
    discard: (key) => ipcRenderer.invoke("files.discard", key),
    showCopy: (key) => ipcRenderer.invoke("files.showCopy", key),
    saveAs: (what) => ipcRenderer.invoke("files.saveAs", what),
    saveAgain: (target) => ipcRenderer.invoke("files.saveAgain", target),
    showSaved: (target) => ipcRenderer.invoke("files.showSaved", target),
  },
  voice: {
    state: (computer) => ipcRenderer.invoke("voice.state", computer),
    onState: (listener) => subscribe("voice.state", listener),
    download: (model) => ipcRenderer.invoke("voice.download", model),
    cancelDownload: () => ipcRenderer.invoke("voice.cancelDownload"),
    deleteModel: (model) => ipcRenderer.invoke("voice.deleteModel", model),
    setMicrophone: (id) => ipcRenderer.invoke("voice.setMicrophone", id),
    allowed: () => ipcRenderer.invoke("voice.allowed"),
    begin: (take) => ipcRenderer.invoke("voice.begin", take),
    phrase: (take, samples) => ipcRenderer.invoke("voice.phrase", take, samples),
    end: (take) => ipcRenderer.send("voice.end", take),
    openPrivacy: () => ipcRenderer.invoke("voice.openPrivacy"),
    showModels: () => ipcRenderer.invoke("voice.showModels"),
  },
  paste: (plain) => ipcRenderer.invoke("paste", plain),
  edit: (action) => ipcRenderer.invoke("edit", action),
  setMenus: (menus) => ipcRenderer.invoke("menus", menus),
  onMenu: (listener) => subscribe("menu", listener),
  copyText: (text) => ipcRenderer.invoke("copyText", text),
  openLink: (url) => ipcRenderer.invoke("openLink", url),
  openFile: (folder, path) => ipcRenderer.invoke("openFile", folder, path),
  showFile: (folder, path) => ipcRenderer.invoke("showFile", folder, path),
  pickFolder: () => ipcRenderer.invoke("pickFolder"),
  openInVsCode: (folder) => ipcRenderer.invoke("openInVsCode", folder),
};

contextBridge.exposeInMainWorld("acta", bridge);
