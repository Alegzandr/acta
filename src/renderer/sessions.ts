/**
 * The agents' sessions as the page knows them, and which one each page shows.
 * Small, since it loads with the app: the terminal itself loads when it is
 * first shown.
 */

import { type Provider, promptFor } from "../shared/providers.ts";
import { type Instance, instancesOf, isRunning, type PageId, type Sessions } from "../shared/sessions.ts";
import { store } from "./store.ts";
import { focusView } from "./workbench/focus.ts";

export const sessions = store<Sessions>({ instances: [], live: [], usage: {}, skipped: false });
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

/** Sessions whose screen takes the focus as it comes: what started them had it, and is gone. */
export const comingWithFocus = new Set<string>();

async function showNew(page: PageId, started: Promise<string | null>): Promise<void> {
  focusView(viewOfPage(page));
  const key = await started;
  if (!key) return;
  select(page, key);
  // Asked again: the first time, the view had only what was there before.
  comingWithFocus.add(key);
  focusView(viewOfPage(page));
}
/** A new session on `page`, shown and focused: of the agent that starts by default, unless one is named. Nothing at the limit. */
export const startSession = (page: PageId, prompt?: string, agent?: Provider): Promise<void> =>
  showNew(page, window.acta.sessions.start(page, prompt, agent));
export const startReview = (page: string): Promise<void> => showNew(page, window.acta.sessions.review(page));

/** The conversation of `page` that is on screen, or its first: a review takes no word from anyone. */
export const conversationOn = (
  page: PageId,
  chosen = selected.get(),
  all = sessions.get().instances,
): Instance | undefined =>
  shownInstance(
    all.filter(({ title }) => title === null),
    chosen,
    page,
  );

/**
 * Has the agent of `page` run `command`: typed for the user when its session
 * sits idle at its prompt, its first message when it is not running. "busy"
 * when it works or asks something: nothing is typed then.
 */
export async function sendToPage(page: PageId, command: string): Promise<"sent" | "busy"> {
  const instance = conversationOn(page);
  if (instance) select(page, instance.key);
  if (!instance) await startSession(page, command);
  else if (!isRunning(instance)) await window.acta.sessions.restart(instance.key, command);
  else {
    const { screens } = await import("./terminal/screens.ts");
    const screen = screens.get(instance.key);
    if (!screen?.idle) return "busy";
    screen.send(promptFor(instance.provider, command));
  }
  return "sent";
}
