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

export function useAskAgent({ t, toast, preferences }: App, page: PageId) {
  const { instances } = useSessions();
  useSelected();
  const conversation = page === null ? undefined : conversationOn(page, undefined, instances);
  // It goes to the conversation the page has, whoever started it.
  const agent = conversation?.provider ?? defaultAgent(preferences.providers);
  const state = setups.use()[agent];
  // Until the first check has answered, nothing says that it is not.
  const status = state ? setupStatus(state) : "pending";
  const ready = status === "ready" || status === "pending";
  return {
    ready,
    agent: named(agent),
    /** `busy`: what is said when it works, or waits for an answer. */
    ask: async (command: string, busy: Parameters<App["t"]>[0]) => {
      // The command is the plugin's: without it, the agent would not know it.
      if (!ready) return setupDialog.set({ ask: "install", agent });
      if ((await sendToPage(page, command)) === "busy") toast(t(busy, named(agent)));
      focusView("terminal");
    },
  };
}
