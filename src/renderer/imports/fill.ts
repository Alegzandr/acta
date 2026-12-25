/** "Fill from this folder with" the agent that starts by default: `/acta:init` in the session of a project's page. */
import { shortId } from "../../core/model.ts";
import { isSetUp } from "../../shared/agent-setup.ts";
import { named } from "../../shared/i18n/index.ts";
import { defaultAgent } from "../../shared/providers.ts";
import type { AppContext } from "../context.ts";
import { useQuery } from "../data.ts";
import { conversationOn, sendToPage, useSelected, useSessions } from "../sessions.ts";
import { setupDialog, setups } from "../settings/state.ts";
import { focusView } from "../workbench/focus.ts";

/** Null without a folder of the project's own to read. */
export function useFill(app: Pick<AppContext, "t" | "toast" | "preferences">, projectId: number | null) {
  const { instances } = useSessions();
  useSelected();
  const conversation =
    projectId === null ? undefined : conversationOn(shortId("project", projectId), undefined, instances);
  // It goes to the conversation the page has, whoever started it.
  const agent = conversation?.provider ?? defaultAgent(app.preferences.providers);
  const check = setups.use()[agent]?.check ?? null;
  const folders = useQuery("folders.of", { owner: { level: "project", id: projectId ?? 0 } }).data;
  if (projectId === null || !folders?.length) return null;
  const ready = check !== null && isSetUp(check);
  return {
    ready,
    agent: named(agent),
    run: async () => {
      // The command is the plugin's: without it, the agent would not know it.
      if (!ready) return setupDialog.set({ ask: "install", agent });
      if ((await sendToPage(shortId("project", projectId), "/acta:init")) === "busy") {
        app.toast(app.t("onboarding.fill_busy", named(agent)));
      }
      focusView("terminal");
    },
  };
}
