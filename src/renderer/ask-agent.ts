/** Has the agent of a page run one of Acta's commands, from a button. */
import { setupStatus } from "../shared/agent-setup.ts";
import { named } from "../shared/i18n/index.ts";
import { defaultAgent } from "../shared/providers.ts";
import type { PageId } from "../shared/sessions.ts";
import type { AppContext } from "./context.ts";
import { conversationOn, sendToPage, useSelected, useSessions } from "./sessions.ts";
import { setupDialog, setups } from "./settings/state.ts";
import { focusView } from "./workbench/focus.ts";

type App = Pick<AppContext, "t" | "toast" | "preferences">;

/** Who would run it, and whether it can. */
function answering({ preferences }: App, page: PageId) {
  const conversation = page === null ? undefined : conversationOn(page);
  // It goes to the conversation the page has, whoever started it.
  const agent = conversation?.provider ?? defaultAgent(preferences.providers);
  const state = setups.get()[agent];
  // Until the first check has answered, nothing says that it is not.
  const status = state ? setupStatus(state) : "pending";
  return { agent, ready: status === "ready" || status === "pending" };
}

/** `busy`: what is said when it works, or waits for an answer. */
export async function askAgent(app: App, page: PageId, command: string, busy: Parameters<App["t"]>[0]): Promise<void> {
  const { agent, ready } = answering(app, page);
  // The command is the plugin's: without it, the agent would not know it.
  if (!ready) return setupDialog.set({ ask: "install", agent });
  if ((await sendToPage(page, command)) === "busy") app.toast(app.t(busy, named(agent)));
  focusView("terminal");
}

export function useAskAgent(app: App, page: PageId) {
  useSessions();
  useSelected();
  setups.use();
  const { agent, ready } = answering(app, page);
  return {
    ready,
    agent: named(agent),
    ask: (command: string, busy: Parameters<App["t"]>[0]) => askAgent(app, page, command, busy),
  };
}
