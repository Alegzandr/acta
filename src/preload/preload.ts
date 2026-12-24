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
  exchange: {
    backup: (what) => ipcRenderer.invoke("exchange.backup", what),
    handover: (what) => ipcRenderer.invoke("exchange.handover", what),
    showSaved: () => ipcRenderer.invoke("exchange.showSaved"),
    chooseImport: () => ipcRenderer.invoke("exchange.chooseImport"),
    openImport: (passphrase) => ipcRenderer.invoke("exchange.openImport", passphrase),
    previewInto: (into) => ipcRenderer.invoke("exchange.previewInto", into),
    import: (into) => ipcRenderer.invoke("exchange.import", into),
    closeImport: () => ipcRenderer.invoke("exchange.closeImport"),
    restore: (snapshot) => ipcRenderer.invoke("exchange.restore", snapshot),
    reset: (options, anyway) => ipcRenderer.invoke("exchange.reset", options, anyway),
    resetScope: () => ipcRenderer.invoke("exchange.resetScope"),
    cancelReset: () => ipcRenderer.invoke("exchange.cancelReset"),
    retry: () => ipcRenderer.invoke("exchange.retry"),
    startEmpty: () => ipcRenderer.invoke("exchange.startEmpty"),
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
  ready: {
    state: () => ipcRenderer.invoke("ready.state"),
    onChanged: (listener) => subscribe("ready", listener),
    check: (soon) => ipcRenderer.invoke("ready.check", soon),
    install: (tool, command) => ipcRenderer.invoke("ready.install", tool, command),
    signIn: () => ipcRenderer.invoke("ready.signIn"),
  },
  showDatabase: () => ipcRenderer.invoke("showDatabase"),
  showLog: () => ipcRenderer.invoke("showLog"),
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
