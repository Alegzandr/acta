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
  web: {
    state: () => ipcRenderer.invoke("web.state"),
    onChanged: (listener) => subscribe("web", listener),
    onFocused: (listener) => subscribe("web.focused", listener),
    onCommand: (listener) => subscribe("web.command", listener),
    open: (kind, page) => ipcRenderer.invoke("web.open", kind, page),
    close: (key) => ipcRenderer.invoke("web.close", key),
    go: (key, address) => ipcRenderer.invoke("web.go", key, address),
    clear: (kind) => ipcRenderer.invoke("web.clear", kind),
    outside: (key) => ipcRenderer.invoke("web.outside", key),
    place: (key, at) => ipcRenderer.send("web.place", key, at),
    focus: (key) => ipcRenderer.send("web.focus", key),
    leave: () => ipcRenderer.send("web.leave"),
    back: (key) => ipcRenderer.send("web.back", key),
    forward: (key) => ipcRenderer.send("web.forward", key),
    reload: (key) => ipcRenderer.send("web.reload", key),
    stop: (key, stopped) => ipcRenderer.send("web.stop", key, stopped),
    done: (key) => ipcRenderer.send("web.done", key),
    answer: (key, url, opens) => ipcRenderer.send("web.answer", key, url, opens),
    toggleDevTools: (key) => ipcRenderer.send("web.toggleDevTools", key),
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
  network: {
    route: () => ipcRenderer.invoke("network.route"),
    test: () => ipcRenderer.invoke("network.test"),
    onAnswer: (listener) => subscribe("network.answer", listener),
  },
  claude: {
    setup: () => ipcRenderer.invoke("claude.setup"),
    onSetup: (listener) => subscribe("claude.setup", listener),
    check: () => ipcRenderer.invoke("claude.check"),
    install: (projectId) => ipcRenderer.invoke("claude.install", projectId),
    remove: () => ipcRenderer.invoke("claude.remove"),
  },
  showDatabase: () => ipcRenderer.invoke("showDatabase"),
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
