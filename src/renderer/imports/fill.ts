/** "Fill from this folder with Claude Code": `/acta:init` in the session of a project's page. */
import { shortId } from "../../core/model.ts";
import { isSetUp } from "../../shared/claude-setup.ts";
import type { AppContext } from "../context.ts";
import { useQuery } from "../data.ts";
import { sendToPage } from "../sessions.ts";
import { claudeSetup, setupDialog } from "../settings/state.ts";
import { focusView } from "../workbench/focus.ts";

/** Null without a folder of the project's own to read. */
export function useFill(app: Pick<AppContext, "t" | "toast">, projectId: number | null) {
  const { check } = claudeSetup.use();
  const folders = useQuery("folders.of", { owner: { level: "project", id: projectId ?? 0 } }).data;
  if (projectId === null || !folders?.length) return null;
  const ready = check !== null && isSetUp(check);
  return {
    ready,
    run: async () => {
      // The command is the plugin's: without it, Claude Code would not know it.
      if (!ready) return setupDialog.set("install");
      if ((await sendToPage(shortId("project", projectId), "/acta:init")) === "busy") {
        app.toast(app.t("onboarding.fill_busy"));
      }
      focusView("terminal");
    },
  };
}
