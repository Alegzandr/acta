/** A page of the app drawn in jsdom over a real store, for what its components do to the data. */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";
import { api, isCommand } from "../src/core/api.ts";
import { toWire } from "../src/core/error.ts";
import type { AppContext } from "../src/renderer/context.ts";
import { translator } from "../src/shared/i18n/index.ts";
import { parsePreferences } from "../src/shared/preferences.ts";
import type { VaultState } from "../src/shared/vault.ts";
import { later, openStore } from "./helpers.ts";

type Call = (name: string, args: unknown) => unknown;

/** Any other part of the bridge: it answers nothing. */
const silent = (parts: Record<string, unknown>): unknown =>
  new Proxy(() => {}, {
    get: (_, name) => (typeof name === "symbol" || name === "then" ? undefined : (parts[name] ?? silent({}))),
    apply: () => Promise.resolve(null),
  });

/** Its modules are read anew: import what is drawn with `import()` after it. */
export async function world() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestIdleCallback", () => 0);
  vi.stubGlobal("cancelIdleCallback", () => {});
  // jsdom lays nothing out.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  const store = openStore();
  const changed = new Set<(only?: string) => void>();
  const calls: { name: string; args: unknown }[] = [];
  /** Waited for before a call of that name is answered. */
  const held = new Map<string, Promise<void>>();
  const failing = new Set<string>();
  const call: Call = async (name, args) => {
    calls.push({ name, args });
    await held.get(name);
    if (failing.has(name)) return { error: { code: "io", message: "" } };
    try {
      const run = api[name as keyof typeof api] as (s: typeof store, a: unknown) => unknown;
      const ok = await run(store, args);
      if (isCommand(name as keyof typeof api) && ok !== false) for (const listener of changed) listener();
      return { ok: ok === undefined ? null : JSON.parse(JSON.stringify(ok)) };
    } catch (error) {
      return { error: toWire(error) };
    }
  };
  vi.resetModules();
  const restarted: string[] = [];
  const copied: string[] = [];
  /** Addresses given to the browser. */
  const opened: string[] = [];
  /** The vault as the main process tells it, and what it answers; an error for the rest. */
  const vaultState = { unlocked: false, windowsHello: false } as VaultState;
  const vaultAnswers: Record<string, (args: never) => unknown> = { state: () => ({ ok: vaultState }) };
  /** Its calls for backups and imports. */
  const exchange: Record<string, (args: never) => unknown> = {};
  const vaultListeners = new Set<(state: VaultState) => void>();
  const setVault = (patch: Partial<VaultState>) =>
    act(async () => {
      Object.assign(vaultState, patch);
      for (const listener of vaultListeners) listener({ ...vaultState });
    });
  Object.assign(window, {
    acta: silent({
      call,
      onChanged: (listener: () => void) => {
        changed.add(listener);
        return () => changed.delete(listener);
      },
      openLink: async (url: string) => opened.push(url) > 0,
      mailApp: async () => "Outlook",
      copyText: async (text: string) => void copied.push(text),
      vault: async (name: string, args: never) =>
        (await vaultAnswers[name]?.(args)) ?? { error: { code: "invalid", message: "" } },
      onVault: (listener: (state: VaultState) => void) => void vaultListeners.add(listener),
      exchange: silent(exchange),
      agents: silent({ setups: async () => ({}) }),
      zoom: async () => ({ applied: 100, limit: 200 }),
      web: silent({ state: async () => ({ instances: [], unreachable: null }) }),
      sessions: silent({
        state: async () => ({ instances: [], live: [], usage: {}, skipped: false }),
        restart: async (key: string) => void restarted.push(key),
      }),
    }),
  });
  const { Context } = await import("../src/renderer/context.ts");
  const { StringsProvider } = await import("../src/renderer/design/strings.tsx");
  const toasts: string[] = [];
  const app = {
    info: { platform: "linux" },
    preferences: parsePreferences({}),
    setPreferences() {},
    t: translator("en"),
    route: null,
    go() {},
    toast: (text: string) => void toasts.push(text),
  } as unknown as AppContext;
  const roots: Root[] = [];
  const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 30))));
  const draw = async (page: ReactNode) => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    roots.push(root);
    const render = (node: ReactNode) =>
      act(async () =>
        root.render(
          <Context value={app}>
            <StringsProvider value={app.t as never}>{node}</StringsProvider>
          </Context>,
        ),
      );
    await render(page);
    await settle();
    return {
      host,
      render: async (node: ReactNode) => {
        await render(node);
        await settle();
      },
      close: async () => {
        roots.splice(roots.indexOf(root), 1);
        await act(async () => root.unmount());
        await settle();
      },
    };
  };
  later(() => {
    for (const root of roots) act(() => root.unmount());
    document.body.replaceChildren();
  });
  /** What another process wrote is read again. */
  const agent = async (write: () => unknown) => {
    write();
    await act(async () => {
      for (const listener of changed) listener();
    });
    await settle();
  };
  return {
    store,
    app,
    toasts,
    calls,
    held,
    failing,
    restarted,
    copied,
    opened,
    vaultAnswers,
    setVault,
    exchange,
    draw,
    settle,
    agent,
  };
}

export async function type(field: Element | null, text: string): Promise<void> {
  const of = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(of.prototype, "value")?.set?.call(field, text);
    field?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

export async function press(target: Element | null, key: string, held: KeyboardEventInit = {}): Promise<void> {
  await act(async () => {
    target?.dispatchEvent(new KeyboardEvent("keydown", { key, ...held, bubbles: true, cancelable: true }));
    await new Promise((done) => setTimeout(done, 30));
  });
}

export async function click(target: Element | null | undefined): Promise<void> {
  await act(async () => {
    (target as HTMLElement).click();
    await new Promise((done) => setTimeout(done, 30));
  });
}

/** By its text, or what it is said to do. */
export const button = (name: string) =>
  [...document.querySelectorAll("button")].find(
    (one) => one.textContent === name || one.getAttribute("aria-label") === name,
  );
