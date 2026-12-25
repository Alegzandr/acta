/** "Getting started", while a page has no topic: the steps of the first run, each doing its thing. */
import type { ProjectTree } from "../../core/model.ts";
import { isSetUp } from "../../shared/claude-setup.ts";
import { openCapture } from "../capture/open.ts";
import { useKeys } from "../commands/hints.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import type { StartStep } from "../design/index.ts";
import { useFill } from "../imports/fill.ts";
import { startSession, useSessions } from "../sessions.ts";
import { claudeSetup, setupDialog } from "../settings/state.ts";

/** Without the project's tree, on an epic, what concerns the whole project is left out. */
export function useStartSteps(tree: ProjectTree | undefined, page: string): StartStep[] {
  const app = useApp();
  const { t } = app;
  const keys = useKeys();
  const { check } = claudeSetup.use();
  const { instances } = useSessions();
  const projectId = tree?.project.id ?? null;
  const fill = useFill(app, projectId);
  const filled = useQuery("imports.toUndo", { id: projectId ?? 0 }).data != null;
  const setup: StartStep = {
    ...{ id: "claude", title: t("cmd.setup"), done: check !== null && isSetUp(check) },
    onOpen: () => setupDialog.set("install"),
  };
  return [
    ...(tree ? [setup] : []),
    ...(fill
      ? [
          {
            ...{ id: "fill", title: t("onboarding.fill"), done: filled },
            hint: t(fill.ready ? "onboarding.fill_tip" : "onboarding.fill_needs_setup"),
            onOpen: () => void fill.run(),
          },
        ]
      : []),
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
