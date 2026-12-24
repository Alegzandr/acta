/**
 * Claude Code sessions as the page knows them, and what the tool window at the
 * right shows. Small, since it loads with the app: the terminal itself loads
 * when it is first shown.
 */
import { useSyncExternalStore } from "react";
import { type Instance, instancesOf, isRunning, type PageId, type Sessions } from "../shared/sessions.ts";

/** A value that lives outside the page's components. */
export function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  return {
    get: () => value,
    set(next: T) {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe,
    use: () => useSyncExternalStore(subscribe, () => value),
  };
}

export const sessions = store<Sessions>({ instances: [], live: [], usage: null, skipped: false });
window.acta.sessions.onChanged(sessions.set);
void window.acta.sessions.state().then(sessions.set);
export const useSessions = sessions.use;

export type ToolView = "page" | "free" | "sessions";
interface Tools {
  view: ToolView;
  /** The instance last shown of each page. */
  selected: Partial<Record<string, string>>;
}
const tools = store<Tools>({ view: "page", selected: {} });
export const useTools = tools.use;

const nameOf = (page: PageId) => page ?? "free";

/** The instance of `page` in view: the one last chosen, else its first. */
export function shownInstance(all: Instance[], { selected }: Tools, page: PageId): Instance | undefined {
  const own = instancesOf(all, page);
  return own.find(({ key }) => key === selected[nameOf(page)]) ?? own[0];
}

export function showView(view: ToolView): void {
  tools.set({ ...tools.get(), view });
}

export function select(page: PageId, key: string): void {
  const { selected } = tools.get();
  tools.set({ view: page === null ? "free" : "page", selected: { ...selected, [nameOf(page)]: key } });
}

/** Set when the user asks for the terminal, and taken by the view that gets the focus. */
let focusAsked = false;
export const askFocus = () => {
  focusAsked = true;
};
export function takeFocus(): boolean {
  const asked = focusAsked;
  focusAsked = false;
  return asked;
}

/** A new session on `page`, shown and focused. Nothing at the limit. */
export async function startSession(page: PageId, prompt?: string): Promise<void> {
  askFocus();
  const key = await window.acta.sessions.start(page, prompt);
  if (key) select(page, key);
}

/**
 * Has Claude Code of `page` run `command`: typed for the user when its session
 * sits idle at its prompt, its first message when it is not running. "busy"
 * when it works or asks something: nothing is typed then.
 */
export async function sendToPage(page: PageId, command: string): Promise<"sent" | "busy"> {
  const instance = shownInstance(sessions.get().instances, tools.get(), page);
  if (!instance) await startSession(page, command);
  else if (!isRunning(instance)) await window.acta.sessions.restart(instance.key, command);
  else {
    const { screens } = await import("./terminal/screens.ts");
    const screen = screens.get(instance.key);
    if (!screen?.idle) return "busy";
    screen.send(command);
  }
  return "sent";
}
