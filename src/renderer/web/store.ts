/**
 * The chats and the browsers of the agents as the page knows them, which one
 * each page shows, and whose keyboard it is. Small: it loads with the app.
 */

import { MessageCircle } from "lucide-react";
import { ABOUT, isProvider, type Provider } from "../../shared/providers.ts";
import {
  inPanel,
  instancesOf,
  WEB_PER_PAGE_MAX,
  type WebInstance,
  type WebKind,
  type WebState,
} from "../../shared/web.ts";
import { NEXT_INSTANCE, PREVIOUS_INSTANCE } from "../../shared/web-keys.ts";
import { runCommand, useCommands } from "../commands/use-commands.ts";
import { useApp } from "../context.ts";
import { pick } from "../pick.tsx";
import { useSessionPage } from "../session-page.ts";
import { store } from "../store.ts";
import { focusView } from "../workbench/focus.ts";
import { stepInstance } from "../workbench/instance-keys.ts";

export const web = store<WebState>({ instances: [], unreachable: null });
window.acta.web.onChanged(web.set);
void window.acta.web.state().then(web.set);

export const VIEW_OF = { chat: "chat", browser: "agent_browser" } as const;

const selected = store<Partial<Record<string, string>>>({});
const slotOf = (kind: WebKind, page: string) => `${kind} ${page}`;
export function select({ kind, page }: { kind: WebKind; page: string }, key: string): void {
  selected.set({ ...selected.get(), [slotOf(kind, page)]: key });
}

/** An extension opened one, or went back to it. */
window.acta.web.onSelect((key) => {
  const browser = web.get().instances.find((one) => one.key === key);
  if (browser) select(browser, key);
});

/** Those of `page`, and the one in view: the one last chosen, else its first. */
export function useOwn(kind: WebKind, page: string | null): { own: WebInstance[]; shown: WebInstance | undefined } {
  const chosen = selected.use();
  const own = instancesOf(web.use().instances, kind, page);
  return { own, shown: page ? (own.find(({ key }) => key === chosen[slotOf(kind, page)]) ?? own[0]) : undefined };
}

/** A new one on `page`, shown and focused. Null at the limit. */
export async function openWeb(kind: WebKind, page: string, agent?: Provider): Promise<string | null> {
  const key = await window.acta.web.open(kind, page, agent);
  if (key) select({ kind, page }, key);
  focusView(VIEW_OF[kind]);
  return key;
}

/** An agent works in a browser of the page on screen, or waits for the user there. */
export function useWebMark(): boolean {
  const page = useSessionPage();
  return web.use().instances.some((i) => i.page === page && (i.busy || i.handoff !== null));
}

/** Wherever the keyboard is. */
export function useWebCommands(): void {
  const page = useSessionPage();
  const { shown } = useOwn("chat", page);
  const { t, preferences } = useApp();
  const panels = preferences.providers.filter(inPanel);
  const { instances } = web.use();
  const open = (kind: WebKind, page: string) => {
    if (kind === "browser" || panels.length < 2) return void openWeb(kind, page);
    pick({
      label: t("tool.chat_new"),
      rows: panels.map((agent) => ({ id: agent, title: ABOUT[agent].who, icon: MessageCircle })),
      onPick: (agent) => isProvider(agent) && void openWeb(kind, page, agent),
    });
  };
  const add = (kind: WebKind) =>
    page
      ? { run: () => open(kind, page), disabled: instancesOf(instances, kind, page).length >= WEB_PER_PAGE_MAX }
      : undefined;
  useCommands({
    "chat.new": panels.length > 0 ? add("chat") : undefined,
    "browser.new": add("browser"),
    "chat.browser": { run: () => void window.acta.web.outside(shown?.key ?? null) },
  });
}

// ---- whose keyboard ----

/** The element that stands for a web page in the document. */
const slots = () => [...document.querySelectorAll<HTMLElement>("[data-web]")];
/** The window's page has the keyboard again, not because the user went to the web page's place in it. */
let returning = false;
window.addEventListener("focus", () => {
  returning = true;
  setTimeout(() => {
    returning = false;
  });
});

/** Its place got the focus: the keyboard goes to the web page. */
export function enterWeb(key: string): void {
  if (!returning) window.acta.web.focus(key);
}

window.acta.web.onFocused((key) => {
  const slot = slots().find(({ dataset }) => dataset.web === key);
  if (!slot || slot === document.activeElement) return;
  returning = true;
  slot.focus({ preventScroll: true });
  returning = false;
  // Without the keyboard the document says nothing of it, and the group is the one in use now.
  if (!document.hasFocus()) slot.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
});

/** The command may have left the web page where it was: the keyboard goes back there. */
const RETURN_MS = 150;

window.acta.web.onCommand((id) => {
  if (id.startsWith("zoom.")) return runCommand(id);
  const run = () => {
    window.removeEventListener("focus", run);
    clearTimeout(late);
    // After the document's own events of getting the keyboard.
    setTimeout(() => {
      if (id === NEXT_INSTANCE || id === PREVIOUS_INSTANCE) stepInstance(id === NEXT_INSTANCE ? 1 : -1);
      else runCommand(id);
      setTimeout(() => {
        const active = document.activeElement;
        if (active instanceof HTMLElement && active.dataset.web) window.acta.web.focus(active.dataset.web);
      }, RETURN_MS);
    });
  };
  const late = setTimeout(run, RETURN_MS);
  window.addEventListener("focus", run);
  window.acta.web.leave();
});
