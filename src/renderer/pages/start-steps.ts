/** "Getting started", while a page has no topic: the steps of the first run, each doing its thing. */
import type { ProjectTree } from "../../core/model.ts";
import { isSetUp } from "../../shared/claude-setup.ts";
import { openCapture } from "../capture/open.ts";
import { useKeys } from "../commands/hints.ts";
import { useApp } from "../context.ts";
import type { StartStep } from "../design/index.ts";
import { startSession, useSessions } from "../sessions.ts";
import { claudeSetup, setupDialog } from "../settings/state.ts";

/** Without the project's tree, on an epic, what concerns the whole project is left out. */
export function useStartSteps(tree: ProjectTree | undefined, page: string): StartStep[] {
  const { t } = useApp();
  const keys = useKeys();
  const { check } = claudeSetup.use();
  const { instances } = useSessions();
  const setup: StartStep = {
    ...{ id: "claude", title: t("cmd.setup"), done: check !== null && isSetUp(check) },
    onOpen: () => setupDialog.set("install"),
  };
  return [
    ...(tree ? [setup] : []),
    {
      ...{ id: "note", title: t("onboarding.capture"), hint: t("onboarding.triage"), keys: keys("capture") },
      ...{ done: (tree?.project.inbox ?? 0) > 0, onOpen: () => openCapture() },
    },
    {
      ...{ id: "start", title: t("tool.claude_start"), keys: keys("claude.start") },
      ...{ done: instances.some((one) => one.page === page), onOpen: () => void startSession(page) },
    },
  ];
}
