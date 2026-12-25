/**
 * Claude Code sessions as the page knows them, and which one each page shows.
 * Small, since it loads with the app: the terminal itself loads when it is
 * first shown.
 */
import { type Instance, instancesOf, isRunning, type PageId, type Sessions } from "../shared/sessions.ts";
import { store } from "./store.ts";
import { focusView } from "./workbench/focus.ts";

export const sessions = store<Sessions>({ instances: [], live: [], usage: null, skipped: false });
window.acta.sessions.onChanged(sessions.set);
void window.acta.sessions.state().then(sessions.set);
export const useSessions = sessions.use;

/** The instance last shown of each page. */
type Selected = Partial<Record<string, string>>;
const selected = store<Selected>({});
export const useSelected = selected.use;

const nameOf = (page: PageId) => page ?? "free";

/** The view that holds the sessions of `page`: the terminal follows the page, those of no project have their own. */
export const viewOfPage = (page: PageId) => (page === null ? "free_claude" : "terminal");

/** The instance of `page` in view: the one last chosen, else its first. */
export function shownInstance(all: Instance[], chosen: Selected, page: PageId): Instance | undefined {
  const own = instancesOf(all, page);
  return own.find(({ key }) => key === chosen[nameOf(page)]) ?? own[0];
}

export function select(page: PageId, key: string): void {
  selected.set({ ...selected.get(), [nameOf(page)]: key });
}

/** A new session on `page`, shown and focused. Nothing at the limit. */
export async function startSession(page: PageId, prompt?: string): Promise<void> {
  focusView(viewOfPage(page));
  const key = await window.acta.sessions.start(page, prompt);
  if (key) select(page, key);
}

/**
 * Has Claude Code of `page` run `command`: typed for the user when its session
 * sits idle at its prompt, its first message when it is not running. "busy"
 * when it works or asks something: nothing is typed then.
 */
export async function sendToPage(page: PageId, command: string): Promise<"sent" | "busy"> {
  const instance = shownInstance(sessions.get().instances, selected.get(), page);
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
