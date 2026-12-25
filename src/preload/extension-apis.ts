// biome-ignore-all lint/suspicious/noExplicitAny: what extensions give and get has no type here
/**
 * The parts of `chrome` that extensions use and Electron does not have: tabs,
 * the button, the side panel, menus, and their settings kept the same in every
 * profile (ADR 0026). Runs in the extension's own world, in its worker and in
 * its pages, before its code. `installApis` is sent there as text: it may use
 * nothing of this module.
 */

export interface ExtensionBridge {
  /** Of the main process, which checks everything it is given (`src/main/web/extensions/`). */
  ask(what: string, ...args: unknown[]): Promise<unknown>;
  /** Waits for the user's answer, as a page's own `prompt` does. */
  prompt: ((message: string, value: string) => string | null) | null;
  listen(heard: (name: string, args: unknown[]) => void): void;
}

type Any = Record<string, any>;
type Listener = (...args: any[]) => any;

export function installApis(bridge: ExtensionBridge): void {
  // The worker of a web site comes through here too.
  if (globalThis.location?.protocol !== "chrome-extension:") return;
  const chrome = (globalThis as Any).chrome as Any;
  if (!chrome?.runtime) return;
  const manifest = chrome.runtime.getManifest() as Any;
  const may = new Set<string>(manifest.permissions ?? []);
  const isWorker = typeof (globalThis as Any).document === "undefined";
  const { ask } = bridge;

  const set = (on: Any, name: string, value: unknown) => {
    Object.defineProperty(on, name, { value, configurable: true, enumerable: true, writable: true });
  };
  const events = new Map<string, Set<Listener>>();
  /** What came before anyone listened: a worker is started by the event it is to hear. */
  const early = new Map<string, unknown[][]>();
  const fire = (name: string, args: unknown[]) => {
    for (const listener of events.get(name) ?? []) {
      try {
        listener(...args);
      } catch (error) {
        console.error(error);
      }
    }
  };
  const event = (name: string) => {
    const listeners = new Set<Listener>();
    events.set(name, listeners);
    return {
      addListener(listener: Listener) {
        if (typeof listener !== "function") return;
        if (listeners.size === 0) void ask("listen", name);
        listeners.add(listener);
        const waited = early.get(name);
        early.delete(name);
        for (const args of waited ?? []) queueMicrotask(() => fire(name, args));
      },
      removeListener: (listener: Listener) => void listeners.delete(listener),
      hasListener: (listener: Listener) => listeners.has(listener),
      hasListeners: () => listeners.size > 0,
    };
  };
  /** Answers with a promise, or to the callback given last. */
  const both =
    (answer: (...args: any[]) => unknown) =>
    (...args: unknown[]) => {
      const last = args.at(-1);
      const back = typeof last === "function" ? (args.pop() as Listener) : null;
      const promise = (async () => answer(...args))();
      if (!back) return promise;
      promise.then(back, (error) => {
        console.error(error);
        back();
      });
    };
  const nothing = both(() => undefined);

  // ---- messages ----

  /** Electron takes a popup or a panel for a tab, and extensions tell one from a site by that. */
  const own = `${location.origin === "null" ? `chrome-extension://${chrome.runtime.id}` : location.origin}/`;
  const from = (sender: Any) => {
    if (!sender?.tab || !String(sender.url).startsWith(own)) return sender;
    const { tab: _, ...rest } = sender;
    return rest;
  };
  /** The listeners that Chromium has in the place of those it was given. */
  const hearAs = (on: Any, as: (listener: Listener) => Listener) => {
    if (!on?.addListener) return;
    const given = new Map<Listener, Listener>();
    const [add, remove] = [on.addListener.bind(on), on.removeListener.bind(on)];
    set(on, "addListener", (listener: Listener) => {
      if (given.has(listener)) return;
      given.set(listener, as(listener));
      add(given.get(listener));
    });
    set(on, "removeListener", (listener: Listener) => {
      remove(given.get(listener) ?? listener);
      given.delete(listener);
    });
    set(on, "hasListener", (listener: Listener) => given.has(listener));
  };
  hearAs(
    chrome.runtime.onMessage,
    (listener) => (message: unknown, sender: Any, answer: unknown) => listener(message, from(sender), answer),
  );
  hearAs(chrome.runtime.onConnect, (listener) => (port: Any) => {
    if (port.sender?.tab) set(port, "sender", from(port.sender));
    return listener(port);
  });

  // ---- tabs: the browsers of this profile, in one window ----

  const WINDOW = 1;
  const native = {
    get: chrome.tabs?.get?.bind(chrome.tabs) as Listener,
    query: chrome.tabs?.query?.bind(chrome.tabs) as Listener,
    reload: chrome.tabs?.reload?.bind(chrome.tabs) as Listener,
  };
  interface Place {
    id: number;
    index: number;
    active: boolean;
    status: string;
  }
  const places = async () => (await ask("tabs")) as Place[];
  /** Chromium's own answer, which holds the address only for who may read it, and where Acta has it. */
  const asTab = (known: Any, { index, active, status }: Place) => ({
    ...known,
    ...{ index, active, highlighted: active, selected: active, status, windowId: WINDOW, groupId: -1 },
  });
  const tab = async (id: number) => {
    const place = (await places()).find((one) => one.id === id);
    if (!place) throw new Error(`No tab with id: ${id}.`);
    return asTab(await native.get(id), place);
  };
  if (chrome.tabs) {
    set(chrome.tabs, "TAB_ID_NONE", -1);
    set(chrome.tabs, "TAB_INDEX_NONE", -1);
    set(chrome.tabs, "get", both(tab));
    set(
      chrome.tabs,
      "query",
      both(async (wanted: Any = {}) => {
        const { active, highlighted, index, status, windowId, currentWindow, lastFocusedWindow, ...rest } = wanted;
        if (currentWindow === false || lastFocusedWindow === false) return [];
        if (windowId !== undefined && windowId !== WINDOW && windowId !== -2) return [];
        const [known, all] = await Promise.all([native.query(rest) as Promise<Any[]>, places()]);
        return all
          .filter((one) => active === undefined || one.active === active)
          .filter((one) => highlighted === undefined || one.active === highlighted)
          .filter((one) => index === undefined || one.index === index)
          .filter((one) => status === undefined || one.status === status)
          .flatMap((one) => {
            const found = known.find(({ id }) => id === one.id);
            return found ? [asTab(found, one)] : [];
          });
      }),
    );
    const open = async ({ url, active }: Any = {}) => {
      const address = url === undefined ? undefined : new URL(url, location.href).href;
      const id = (await ask("tabs.create", address, active !== false)) as number | null;
      if (id === null) throw new Error("Acta did not open this tab.");
      return tab(id).catch(() => ({ id, url: address, windowId: WINDOW, active: true }));
    };
    const active = async () => (await places()).find((one) => one.active)?.id;
    set(chrome.tabs, "create", both(open));
    set(
      chrome.tabs,
      "update",
      both(async (...args: any[]) => {
        const [id, { url, active: front }] = typeof args[0] === "number" ? args : [await active(), args[0] ?? {}];
        await ask("tabs.update", id, url === undefined ? null : new URL(url, location.href).href, front === true);
        return tab(id);
      }),
    );
    set(
      chrome.tabs,
      "reload",
      both(async (...args: any[]) => {
        const [id, options] = typeof args[0] === "number" ? args : [await active(), args[0]];
        return native.reload(id, options ?? {});
      }),
    );
    set(
      chrome.tabs,
      "remove",
      both((ids: number | number[]) => ask("tabs.remove", [ids].flat())),
    );
    set(
      chrome.tabs,
      "getCurrent",
      both(() => undefined),
    );
    for (const name of ["onUpdated", "onActivated", "onCreated", "onRemoved"]) {
      set(chrome.tabs, name, event(`tabs.${name}`));
    }
    const shown = async (options: Any = {}) => ({
      ...{ id: WINDOW, focused: true, type: "normal", state: "normal", incognito: false, alwaysOnTop: false },
      ...(options?.populate && { tabs: await chrome.tabs.query({}) }),
    });
    const lastOf = (args: any[]) => args.at(-1);
    set(chrome, "windows", {
      ...{ WINDOW_ID_NONE: -1, WINDOW_ID_CURRENT: -2 },
      get: both((...args) => shown(lastOf(args))),
      getCurrent: both((...args) => shown(lastOf(args))),
      getLastFocused: both((...args) => shown(lastOf(args))),
      getAll: both(async (options) => [await shown(options)]),
      create: both(async ({ url }: Any = {}) => ({
        ...(await shown()),
        tabs: await Promise.all([url ?? []].flat().map((one: string) => open({ url: one }))),
      })),
      update: both(() => shown()),
      remove: nothing,
      ...{ onCreated: event("windows.onCreated"), onRemoved: event("windows.onRemoved") },
      onFocusChanged: event("windows.onFocusChanged"),
    });
  }

  // ---- its button ----

  if (chrome.action) {
    const write = (what: string) => both((details: Any = {}) => ask("action.set", what, details, details.tabId));
    const read = (what: string) => both((details: Any = {}) => ask("action.get", what, details?.tabId));
    for (const name of ["BadgeText", "BadgeBackgroundColor", "BadgeTextColor", "Title", "Popup"]) {
      set(chrome.action, `set${name}`, write(name));
      set(chrome.action, `get${name}`, read(name));
    }
    // Acta shows the picture of its manifest.
    set(chrome.action, "setIcon", nothing);
    set(
      chrome.action,
      "enable",
      both((tabId) => ask("action.set", "Enabled", { enabled: true }, tabId)),
    );
    set(
      chrome.action,
      "disable",
      both((tabId) => ask("action.set", "Enabled", { enabled: false }, tabId)),
    );
    set(
      chrome.action,
      "isEnabled",
      both((tabId) => ask("action.get", "Enabled", tabId)),
    );
    set(
      chrome.action,
      "openPopup",
      both(() => ask("action.open")),
    );
    set(
      chrome.action,
      "getUserSettings",
      both(() => ({ isOnToolbar: true })),
    );
    set(chrome.action, "onClicked", event("action.onClicked"));
  }

  // ---- the side panel ----

  if (may.has("sidePanel")) {
    set(chrome, "sidePanel", {
      open: both((where: Any = {}) => ask("panel.open", where.tabId)),
      close: both((where: Any = {}) => ask("panel.close", where.tabId)),
      setOptions: both((options: Any = {}) => ask("panel.set", options, options.tabId)),
      getOptions: both((options: Any = {}) => ask("panel.get", options.tabId)),
      setPanelBehavior: both((behavior: Any = {}) => ask("panel.behavior", behavior.openPanelOnActionClick === true)),
      getPanelBehavior: both(async () => ({ openPanelOnActionClick: await ask("panel.behavior") })),
      ...{ onOpened: event("panel.onOpened"), onClosed: event("panel.onClosed") },
    });
  }

  // ---- menus ----

  if (may.has("contextMenus")) {
    const clicked = event("menus.onClicked");
    const own = new Map<unknown, Listener>();
    clicked.addListener((info: Any, at: unknown) => own.get(info.menuItemId)?.(info, at));
    let made = 0;
    const item = ({ onclick, ...rest }: Any, id: unknown) => {
      if (typeof onclick === "function") own.set(id, onclick);
      return rest;
    };
    set(chrome, "contextMenus", {
      ACTION_MENU_TOP_LEVEL_LIMIT: 6,
      create(details: Any, back?: Listener) {
        const id = details.id ?? `acta-${++made}`;
        void ask("menus.create", { ...item(details, id), id }).then(() => back?.());
        return id;
      },
      update: both((id, details: Any) => ask("menus.update", id, item(details, id))),
      remove: both((id) => {
        own.delete(id);
        return ask("menus.remove", id);
      }),
      removeAll: both(() => {
        own.clear();
        return ask("menus.removeAll");
      }),
      onClicked: clicked,
    });
  }

  // ---- installed, started ----

  set(chrome.runtime, "onInstalled", event("runtime.onInstalled"));
  set(chrome.runtime, "onStartup", event("runtime.onStartup"));
  set(
    chrome.runtime,
    "openOptionsPage",
    both(() => ask("options")),
  );
  set(chrome.runtime, "setUninstallURL", nothing);

  // ---- what neither has ----

  /** Present, as its manifest says that it may use them: absent, the first line that listens to one would end the worker. */
  const absent = (space: string) =>
    new Proxy({} as Any, {
      get(kept, name) {
        if (typeof name !== "string" || name === "then") return undefined;
        kept[name] ??= /^on[A-Z]/.test(name)
          ? event(`${space}.${name}`)
          : both(() => Promise.reject(new Error(`chrome.${space}.${name} is not available in Acta.`)));
        return kept[name];
      },
    });
  for (const space of ["cookies", "downloads", "identity", "notifications", "webNavigation"]) {
    if (may.has(space) && !chrome[space]) set(chrome, space, absent(space));
  }
  if (!chrome.commands) {
    set(chrome, "commands", { getAll: both(() => []), onCommand: event("commands.onCommand") });
  }

  // ---- its settings, the same in every profile ----

  const areas = { local: chrome.storage?.local as Any, sync: chrome.storage?.sync as Any };
  type Area = keyof typeof areas;
  type Kept = Record<Area, Any>;
  /**
   * What it keeps under the address of a site is about that site as this profile
   * sees it, not a setting: Level up says there whom it works as, which goes
   * with request rules that each profile has of its own.
   */
  const isOfSite = (key: string) => /^https?:\/\//.test(key);
  const settingsOf = (all: Any) => Object.fromEntries(Object.entries(all).filter(([key]) => !isOfSite(key)));
  const SETTLE_MS = 3_000;
  /** Until then what it writes is what it starts with, not what the user chose. */
  let settled = false;
  /** What Acta puts, by area and key, until Chromium says that it changed: not a choice to share again. */
  const puts = new Map<string, string | undefined>();
  const OWN_MS = 2_000;
  const put = async (area: Area, values: Any, gone: string[]) => {
    const all = [...Object.entries(values), ...gone.map((key) => [key, undefined] as const)];
    const written = all.map(([key, value]) => [`${area} ${key}`, JSON.stringify(value)] as const);
    for (const [key, value] of written) puts.set(key, value);
    if (gone.length > 0) await areas[area].remove(gone);
    if (Object.keys(values).length > 0) await areas[area].set(values);
    setTimeout(() => {
      for (const [key, value] of written) if (puts.get(key) === value) puts.delete(key);
    }, OWN_MS);
  };
  const isOwn = (area: Area, key: string, value: unknown) => {
    const name = `${area} ${key}`;
    if (!puts.has(name) || puts.get(name) !== JSON.stringify(value)) return false;
    puts.delete(name);
    return true;
  };
  const replace = async (kept: Kept) => {
    for (const area of ["local", "sync"] as const) {
      const now = (await areas[area].get(null)) as Any;
      const differs = ([key, value]: [string, unknown]) => JSON.stringify(now[key]) !== JSON.stringify(value);
      await put(
        area,
        Object.fromEntries(Object.entries(settingsOf(kept[area])).filter(differs)),
        Object.keys(now).filter((key) => !(key in kept[area] || isOfSite(key))),
      );
    }
  };
  /** As Acta has them now, whatever they were when it said that they changed. */
  const take = async () => {
    const kept = (await ask("settings.now")) as Kept | null;
    if (kept) await replace(kept);
  };
  /** One after the other, and one for all those that wait. */
  let work = Promise.resolve();
  let takes = false;
  const takeNext = () => {
    if (takes) return;
    takes = true;
    work = work
      .then(() => {
        takes = false;
        return take();
      })
      .catch(() => {});
  };
  const share = async () => {
    /** A worker that a change woke hears of it before Acta answered. */
    let waiting: unknown[][] = [];
    chrome.storage.onChanged.addListener((changes: Record<string, Any>, area: Area) => {
      if (!(area in areas)) return;
      const entries = Object.entries(changes).filter(
        ([key, { newValue }]) => !isOfSite(key) && !isOwn(area, key, newValue),
      );
      if (entries.length === 0) return;
      const values = Object.fromEntries(
        entries.flatMap(([key, { newValue }]) => (newValue === undefined ? [] : [[key, newValue]])),
      );
      const gone = entries.filter(([, { newValue }]) => newValue === undefined).map(([key]) => key);
      if (settled) void ask("settings.changed", area, values, gone);
      else waiting.push([area, values, gone]);
    });
    const answer = (await ask("settings.start")) as { kept: Kept | null; isNew: boolean; isFirst: boolean };
    const { kept, isNew, isFirst } = answer;
    if (kept) await replace(kept);
    if (kept && isNew) {
      await new Promise((later) => setTimeout(later, SETTLE_MS));
      await take();
    }
    if (isFirst) {
      waiting = [];
      const all = { local: settingsOf(await areas.local.get(null)), sync: settingsOf(await areas.sync.get(null)) };
      const others = (await ask("settings.first", all)) as Kept | undefined;
      if (others) await replace(others);
    }
    settled = true;
    if (!kept) for (const change of waiting) void ask("settings.changed", ...change);
  };
  const clear = async () => {
    await Promise.all([areas.local.clear(), areas.sync.clear()]);
    await ask("settings.cleared");
  };

  bridge.listen((name, args) => {
    if (name === "settings.changed") return takeNext();
    if (name === "settings.clear") return void clear();
    const listeners = events.get(name);
    if (!listeners) return;
    const hear = (heard: unknown[]) => {
      if (listeners.size > 0) return fire(name, heard);
      early.set(name, [...(early.get(name) ?? []), heard].slice(-20));
    };
    // These come with the tab itself, as it is now.
    const id =
      name === "tabs.onUpdated" || name === "action.onClicked" || name === "menus.onClicked" ? args.at(-1) : null;
    if (typeof id !== "number") return hear(args);
    tab(id).then(
      (one) => hear([...args.slice(0, -1), one]),
      () => {},
    );
  });
  if (isWorker && chrome.storage?.local) work = share().catch(() => {});
  // Electron has none.
  const { prompt } = bridge;
  if (prompt) set(globalThis as Any, "prompt", (message = "", value = "") => prompt(String(message), String(value)));
}
