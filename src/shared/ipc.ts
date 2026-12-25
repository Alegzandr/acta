/** What the preload exposes to the renderer as `window.acta`. */
import type { Answer } from "../core/answer.ts";
import type { Api, ApiName } from "../core/api.ts";
import type { WireError } from "../core/error.ts";
import type { OpenFiles } from "../core/store/open-files.ts";
import type { VaultActionName, VaultApi } from "../main/vault/actions.ts";
import type { SetupStates } from "./agent-setup.ts";
import type { BrowserSetup, ExtensionAsk, Found, UpdateAnswer } from "./browser-setup.ts";
import type { ExchangeBridge, Lost, Notice } from "./exchange.ts";
import type { FilesBridge } from "./files.ts";
import type { Edit, NativeMenu } from "./menus.ts";
import type { NetworkAnswer, NetworkPlace, NetworkRoute } from "./network.ts";
import type { Asked } from "./opening.ts";
import type { Preferences } from "./preferences.ts";
import type { Provider } from "./providers.ts";
import type { ReadyBridge } from "./ready.ts";
import type { PageId, Sessions, Size } from "./sessions.ts";
import type { FileKept, FileProblem, VaultAsks, VaultState } from "./vault.ts";
import type { VoiceBridge } from "./voice.ts";
import type { Rect, WebKind, WebState } from "./web.ts";
import type { ZoomState } from "./zoom.ts";

/** Answers once the main process has all its other channels. */
export const OPENED = "opened";

export interface AppInfo {
  version: string;
  /** The first launch of this version, on a computer that had an older one. */
  updated: boolean;
  platform: NodeJS.Platform;
  preferences: Preferences;
  /** Set when the database could not be opened: the recovery screen. */
  openError: WireError | null;
  /** Its key is gone or does not fit: what is on the disk, untouched. */
  lost: Lost | null;
  /** Said once, by the page that opens first. */
  notice: Notice | null;
  /** What the page asks as it opens, already answered. */
  first: (Asked & { answer: Answer })[];
  /** The files that were open in tabs, by the number the layout has for each. */
  openFiles: OpenFiles;
}

export type Result<T> = { ok: T } | { error: WireError };
/** What `call` gives: a `Result`, that of a query as text (core/answer.ts). Null: the same as `tag`. */
export type Reply<T> = Result<T> | Answer | null;

/** The queries a change concerns, by the start of their names, when it is not all of them. */
export type Changed = "seen";

export interface Bridge {
  info(): Promise<AppInfo>;
  /** `tag`: that of the answer held, for a query that is asked again. */
  call<N extends ApiName>(
    name: N,
    args: Parameters<Api[N]>[1],
    tag?: string,
  ): Promise<Reply<Awaited<ReturnType<Api[N]>>>>;
  /** The vault's secrets go through here and nowhere else (main/vault/actions.ts). */
  vault<N extends VaultActionName>(
    name: N,
    args: Parameters<VaultApi[N]>[0],
  ): Promise<Result<Awaited<ReturnType<VaultApi[N]>>>>;
  /** A file dropped on a certificate, read by the main process. */
  vaultDrop(id: number, file: File): Promise<Result<FileKept | FileProblem | null>>;
  onVault(listener: (state: VaultState) => void): () => void;
  /** What the agents ask of it. */
  onVaultAsks(listener: (asks: VaultAsks) => void): () => void;
  setPreferences(patch: Partial<Preferences>): Promise<Preferences>;
  /** The data changed, here or in another process. Returns the unsubscribe. */
  onChanged(listener: (only?: Changed) => void): () => void;
  onPreferences(listener: (preferences: Preferences) => void): () => void;
  /** What the window has room for of the zoom chosen. */
  zoom(): Promise<ZoomState>;
  onZoom(listener: (zoom: ZoomState) => void): () => void;
  sessions: SessionsBridge;
  web: WebBridge;
  browser: BrowserBridge;
  files: FilesBridge;
  voice: VoiceBridge;
  exchange: ExchangeBridge;
  /** A new version on the disk, which a restart applies. */
  update: {
    ready(): Promise<boolean>;
    onReady(listener: () => void): () => void;
    /** Just after a key or a click. The name of what is being installed, which a restart would cut short; else null. */
    restart(): Promise<string | null>;
  };
  network: {
    /** What applies now. */
    route(): Promise<NetworkRoute>;
    /** Tries the places Acta reaches; each answer goes to `onAnswer`. Resolves after the last. */
    test(): Promise<void>;
    onAnswer(listener: (place: NetworkPlace, answer: NetworkAnswer) => void): () => void;
  };
  /** Acta's plugin in the agents that are on, with its rules and status line in Claude Code. */
  agents: {
    setups(): Promise<SetupStates>;
    onSetups(listener: (states: SetupStates) => void): () => void;
    check(): Promise<void>;
    /** Also turns Claude Code's own memory off in this project's folders. */
    install(agent: Provider, projectId: number | null): Promise<void>;
    /** Whether nothing of Acta is left in it. */
    remove(agent: Provider): Promise<boolean>;
  };
  /** What the agents need on this computer. */
  ready: ReadyBridge;
  /** The database file, selected in the system's file manager; or Acta's log. */
  showDatabase(): Promise<void>;
  showLog(): Promise<void>;
  /** Opens a web or e-mail address outside Acta, just after a key or a click; anything else is ignored, and false. */
  openLink(url: string): Promise<boolean>;
  /** What the computer opens an e-mail address with, by its name; empty when nothing does. */
  mailApp(): Promise<string>;
  /** Puts a text on the clipboard. */
  copyText(text: string): Promise<void>;
  /** Pastes where the focus is, just after a key or a click: a page may not read the clipboard by itself. */
  paste(plain: boolean): Promise<void>;
  /** Done where the focus is, as its key would. */
  edit(action: Edit): Promise<void>;
  /** macOS: what the system's menu bar shows, and the item chosen there. */
  setMenus(menus: NativeMenu[]): Promise<void>;
  onMenu(listener: (id: string) => void): () => void;
  // A file of a linked folder, by the folder's record and its path in it. Just after a key or a click too.
  /** In the system's app for it: false when it would run as a program, or could not be opened. */
  openFile(folder: number, path: string): Promise<boolean>;
  /** Selected in the system's file manager. */
  showFile(folder: number, path: string): Promise<void>;
  /** The system's window to choose a folder. Null when nothing was chosen. */
  pickFolder(): Promise<string | null>;
  /** False when it could not be started. */
  openInVsCode(folder: number): Promise<boolean>;
}

/** The agents in Acta's terminal. `key` names an instance, `run` one of its starts. */
export interface SessionsBridge {
  state(): Promise<Sessions>;
  onChanged(listener: (sessions: Sessions) => void): () => void;
  onData(listener: (key: string, run: number, text: string) => void): () => void;
  /** The new instance's key; null at the limit. */
  start(page: PageId, prompt?: string, agent?: Provider): Promise<string | null>;
  /** Codex reads what is not committed in the page's folder, and says what is wrong with it. */
  review(page: PageId): Promise<string | null>;
  restart(key: string, prompt?: string): Promise<void>;
  end(key: string): Promise<void>;
  close(key: string): Promise<void>;
  chooseFolder(key: string, save: boolean): Promise<void>;
  locate(key: string): Promise<void>;
  dismissSkipped(): Promise<void>;
  open(key: string, run: number, size: Size): void;
  resize(key: string, size: Size): void;
  input(key: string, text: string): void;
  /** `length` characters of its output were drawn. */
  drawn(key: string, run: number, length: number): void;
}

/** The profiles of the browser and its extensions (ADR 0026). `key` names a browser. */
export interface BrowserBridge {
  state(): Promise<BrowserSetup>;
  onChanged(listener: (setup: BrowserSetup) => void): () => void;
  /** Its id, or null: no name, one that is taken, or too many. */
  addProfile(name: string): Promise<string | null>;
  renameProfile(id: string, name: string): Promise<boolean>;
  /** Just after a key or a click, as all that installs or deletes. Its browsers go to the first profile. */
  removeProfile(id: string): Promise<boolean>;
  /** The browser opens its page again with these sign-ins. */
  setProfile(key: string, id: string): Promise<boolean>;
  /** An extension of the store, by its address there or its id. Installed once the user agreed to what it says. */
  find(typed: string): Promise<Found | null>;
  /** Asks for a file. Null: none was chosen. */
  findFile(): Promise<Found | null>;
  install(token: string): Promise<boolean>;
  removeExtension(id: string): Promise<void>;
  switchIn(id: string, profile: string, on: boolean): Promise<void>;
  /** Looks for new versions. False when the store did not answer. */
  update(): Promise<UpdateAnswer>;
  /** The new version that asks for more. */
  allow(id: string): Promise<boolean>;
  press(key: string, extension: string): Promise<void>;
  closePanel(key: string): Promise<void>;
  onAsks(listener: (asks: ExtensionAsk[]) => void): () => void;
  answer(id: number, text: string | null): Promise<void>;
}

/** The chats and the browsers of the agents. `key` names one. What their pages hold never comes through here. */
export interface WebBridge {
  state(): Promise<WebState>;
  onChanged(listener: (state: WebState) => void): () => void;
  /** The user went into its web page. */
  onFocused(listener: (key: string) => void): () => void;
  /** A key that Acta keeps was pressed in a web page: the command it runs. */
  onCommand(listener: (id: string) => void): () => void;
  /** A new one on `page`, a chat with `agent`: its key, or null at the limit. */
  open(kind: WebKind, page: string, agent?: Provider): Promise<string | null>;
  close(key: string): Promise<void>;
  /** False for an address that Acta does not open there. */
  go(key: string, address: string): Promise<boolean>;
  /** Signs out of everything and closes them all. False when something could not be deleted. */
  /** A browser's, for one profile. */
  clear(kind: WebKind, profile?: string): Promise<boolean>;
  /** An extension opened a browser: the one to show on its page. */
  onSelect(listener: (key: string) => void): () => void;
  /** The chat's page in the user's own browser, just after a key or a click. */
  outside(key: string | null, agent?: Provider): Promise<void>;
  /** Where it shows, in the page's own pixels. Null: off screen. */
  place(key: string, at: Rect | null): void;
  /** Gives the keyboard to its web page. */
  focus(key: string): void;
  /** Takes the keyboard back from whichever has it. */
  leave(): void;
  back(key: string): void;
  forward(key: string): void;
  reload(key: string): void;
  /** Stop, or Resume. */
  stop(key: string, stopped: boolean): void;
  /** What Claude Code asked is done. */
  done(key: string): void;
  /** Opens the address that a chat wants outside (`leaving`), or forgets it. */
  answer(key: string, url: string, opens: boolean): void;
  toggleDevTools(key: string): void;
}
