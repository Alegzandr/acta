import { contextBridge, ipcRenderer, webUtils } from "electron";
import { type Bridge, OPENED } from "../shared/ipc.ts";

/** What the page asks before the main process can answer waits here. Then nothing does: `phrase` empties what it sent. */
let opened = false;
const opening = ipcRenderer.invoke(OPENED).then(() => {
  opened = true;
});
const invoke: typeof ipcRenderer.invoke = (channel, ...args) =>
  opened ? ipcRenderer.invoke(channel, ...args) : opening.then(() => ipcRenderer.invoke(channel, ...args));

function subscribe<T extends unknown[]>(channel: string, listener: (...values: T) => void): () => void {
  const forward = (_event: unknown, ...values: unknown[]) => listener(...(values as T));
  ipcRenderer.on(channel, forward);
  return () => ipcRenderer.removeListener(channel, forward);
}

const bridge: Bridge = {
  info: () => invoke("info"),
  call: (name, args, tag) => invoke("call", name, args, tag),
  vault: (name, args) => invoke("vault", name, args),
  vaultDrop: (id, file) => invoke("vault.drop", id, webUtils.getPathForFile(file)),
  onVault: (listener) => subscribe("vault", listener),
  onVaultAsks: (listener) => subscribe("vault.asks", listener),
  setPreferences: (patch) => invoke("preferences", patch),
  onChanged: (listener) => subscribe("changed", listener),
  onPreferences: (listener) => subscribe("preferences", listener),
  zoom: () => invoke("zoom"),
  onZoom: (listener) => subscribe("zoom", listener),
  sessions: {
    state: () => invoke("sessions.state"),
    onChanged: (listener) => subscribe("sessions", listener),
    onData: (listener) => subscribe("sessions.data", listener),
    start: (page, prompt, agent) => invoke("sessions.start", page, prompt, agent),
    review: (page) => invoke("sessions.review", page),
    restart: (key, prompt) => invoke("sessions.restart", key, prompt),
    end: (key) => invoke("sessions.end", key),
    close: (key) => invoke("sessions.close", key),
    chooseFolder: (key, save) => invoke("sessions.chooseFolder", key, save),
    locate: (key) => invoke("sessions.locate", key),
    dismissSkipped: () => invoke("sessions.dismissSkipped"),
    open: (key, run, size) => ipcRenderer.send("sessions.open", key, run, size),
    resize: (key, size) => ipcRenderer.send("sessions.resize", key, size),
    input: (key, text) => ipcRenderer.send("sessions.input", key, text),
    drawn: (key, run, length) => ipcRenderer.send("sessions.drawn", key, run, length),
  },
  web: {
    state: () => invoke("web.state"),
    onChanged: (listener) => subscribe("web", listener),
    onFocused: (listener) => subscribe("web.focused", listener),
    onCommand: (listener) => subscribe("web.command", listener),
    open: (kind, page, agent) => invoke("web.open", kind, page, agent),
    close: (key) => invoke("web.close", key),
    go: (key, address) => invoke("web.go", key, address),
    clear: (kind, profile) => invoke("web.clear", kind, profile),
    onSelect: (listener) => subscribe("web.select", listener),
    outside: (key, agent) => invoke("web.outside", key, agent),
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
  browser: {
    state: () => invoke("browser.state"),
    onChanged: (listener) => subscribe("browser", listener),
    addProfile: (name) => invoke("browser.addProfile", name),
    renameProfile: (id, name) => invoke("browser.renameProfile", id, name),
    removeProfile: (id) => invoke("browser.removeProfile", id),
    setProfile: (key, id) => invoke("browser.setProfile", key, id),
    find: (typed) => invoke("browser.find", typed),
    findFile: () => invoke("browser.findFile"),
    install: (token) => invoke("browser.install", token),
    removeExtension: (id) => invoke("browser.removeExtension", id),
    switchIn: (id, profile, on) => invoke("browser.switchIn", id, profile, on),
    update: () => invoke("browser.update"),
    allow: (id) => invoke("browser.allow", id),
    press: (key, extension) => invoke("browser.press", key, extension),
    closePanel: (key) => invoke("browser.closePanel", key),
    onAsks: (listener) => subscribe("browser.asks", listener),
    answer: (id, text) => invoke("browser.answer", id, text),
  },
  files: {
    copies: () => invoke("files.copies"),
    onCopies: (listener) => subscribe("files.copies", listener),
    onCopyEvent: (listener) => subscribe("files.event", listener),
    open: (id, versionId) => invoke("files.open", id, versionId),
    done: (key) => invoke("files.done", key),
    discard: (key) => invoke("files.discard", key),
    showCopy: (key) => invoke("files.showCopy", key),
    saveAs: (what) => invoke("files.saveAs", what),
    saveAgain: (target) => invoke("files.saveAgain", target),
    showSaved: (target) => invoke("files.showSaved", target),
    readDocument: () => invoke("files.readDocument"),
  },
  voice: {
    state: (computer) => invoke("voice.state", computer),
    onState: (listener) => subscribe("voice.state", listener),
    download: (model) => invoke("voice.download", model),
    cancelDownload: () => invoke("voice.cancelDownload"),
    deleteModel: (model) => invoke("voice.deleteModel", model),
    setMicrophone: (id) => invoke("voice.setMicrophone", id),
    allowed: () => invoke("voice.allowed"),
    begin: (take) => invoke("voice.begin", take),
    phrase(take, samples) {
      const heard = invoke("voice.phrase", take, samples);
      // A copy of the page's, already sent.
      samples.fill(0);
      return heard;
    },
    end: (take) => ipcRenderer.send("voice.end", take),
    openPrivacy: () => invoke("voice.openPrivacy"),
    showModels: () => invoke("voice.showModels"),
  },
  exchange: {
    backup: (what) => invoke("exchange.backup", what),
    handover: (what) => invoke("exchange.handover", what),
    clientDoc: (what) => invoke("exchange.clientDoc", what),
    showSaved: () => invoke("exchange.showSaved"),
    chooseImport: () => invoke("exchange.chooseImport"),
    openImport: (passphrase) => invoke("exchange.openImport", passphrase),
    previewInto: (into) => invoke("exchange.previewInto", into),
    import: (into) => invoke("exchange.import", into),
    closeImport: () => invoke("exchange.closeImport"),
    eraseSnapshots: (records) => invoke("exchange.eraseSnapshots", records),
    restore: (snapshot) => invoke("exchange.restore", snapshot),
    reset: (options, anyway) => invoke("exchange.reset", options, anyway),
    resetScope: () => invoke("exchange.resetScope"),
    cancelReset: () => invoke("exchange.cancelReset"),
    retry: () => invoke("exchange.retry"),
    startFromSnapshot: () => invoke("exchange.startFromSnapshot"),
    startEmpty: () => invoke("exchange.startEmpty"),
  },
  update: {
    ready: () => invoke("update.ready"),
    onReady: (listener) => subscribe("update.ready", listener),
    restart: () => invoke("update.restart"),
  },
  network: {
    route: () => invoke("network.route"),
    test: () => invoke("network.test"),
    onAnswer: (listener) => subscribe("network.answer", listener),
  },
  agents: {
    setups: () => invoke("agents.setups"),
    onSetups: (listener) => subscribe("agents.setups", listener),
    check: () => invoke("agents.check"),
    install: (agent, projectId) => invoke("agents.install", agent, projectId),
    remove: (agent) => invoke("agents.remove", agent),
  },
  ready: {
    state: () => invoke("ready.state"),
    onChanged: (listener) => subscribe("ready", listener),
    check: (soon) => invoke("ready.check", soon),
    install: (tool, command) => invoke("ready.install", tool, command),
    signIn: (agent) => invoke("ready.signIn", agent),
  },
  showDatabase: () => invoke("showDatabase"),
  showLog: () => invoke("showLog"),
  paste: (plain) => invoke("paste", plain),
  edit: (action) => invoke("edit", action),
  setMenus: (menus) => invoke("menus", menus),
  onMenu: (listener) => subscribe("menu", listener),
  copyText: (text) => invoke("copyText", text),
  openLink: (url) => invoke("openLink", url),
  mailApp: () => invoke("mailApp"),
  openFile: (folder, path) => invoke("openFile", folder, path),
  showFile: (folder, path) => invoke("showFile", folder, path),
  pickFolder: () => invoke("pickFolder"),
  openInVsCode: (folder) => invoke("openInVsCode", folder),
};

contextBridge.exposeInMainWorld("acta", bridge);
