/**
 * The agents' sessions as the page knows them, and which one each page shows.
 * Small, since it loads with the app: the terminal itself loads when it is
 * first shown.
 */

import { type Provider, promptFor } from "../shared/providers.ts";
import { type Instance, instancesOf, isRunning, type PageId, type Sessions } from "../shared/sessions.ts";
import { store } from "./store.ts";
import { focusView, viewElement } from "./workbench/focus.ts";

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

/** Sessions whose screen takes the focus as it comes, by what had it then: a button that started them, and is gone. */
const coming = new Map<string, Element | null>();
export const comeWithFocus = (key: string): void => void coming.set(key, document.activeElement);

/** False once the user has gone to write elsewhere. */
const isStillFrom = (from: Element | null, page: PageId): boolean => {
  const at = document.activeElement;
  return !at || at === document.body || at === from || Boolean(viewElement(viewOfPage(page))?.contains(at));
};

/** True once for a session that comes with the focus, unless it was moved since. */
export function takesFocus(key: string, page: PageId): boolean {
  const from = coming.get(key);
  return from !== undefined && coming.delete(key) && isStillFrom(from, page);
}

async function showNew(page: PageId, started: Promise<string | null>): Promise<void> {
  const from = document.activeElement;
  focusView(viewOfPage(page));
  const key = await started;
  if (!key) return;
  select(page, key);
  if (!isStillFrom(from, page)) return;
  // Asked again: the first time, the view had only what was there before.
  comeWithFocus(key);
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

/** The last command sent to each page. */
const asked = new Map<PageId, string>();

/**
 * Has the agent of `page` run `command`: typed for the user when its session
 * sits idle at its prompt, its first message when it is not running. "busy"
 * when it starts, works or asks something: nothing is typed then, and what it
 * was asked before stays.
 */
export async function sendToPage(page: PageId, command: string): Promise<"sent" | "busy"> {
  const instance = conversationOn(page);
  if (instance) select(page, instance.key);
  const phase = instance?.state.phase;
  // Where to start is asked before the command runs: another would take its place.
  const waits = phase === "ask" && (asked.get(page) ?? command) !== command;
  if (phase === "starting" || phase === "ready" || waits) return "busy";
  asked.set(page, command);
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
