/** "Getting started", while a page has no topic: the steps of the first run, each doing its thing. */
import type { Owner, ProjectTree } from "../../core/model.ts";
import { isSetUp } from "../../shared/agent-setup.ts";
import { named } from "../../shared/i18n/index.ts";
import { defaultAgent, onlyAgent } from "../../shared/providers.ts";
import { openCapture } from "../capture/open.ts";
import { useKeys } from "../commands/hints.ts";
import { useApp } from "../context.ts";
import { usePaged, useQuery } from "../data.ts";
import type { StartStep } from "../design/index.ts";
import { useFill } from "../imports/fill.ts";
import { startSession, useSessions } from "../sessions.ts";
import { openSettings, setupDialog, setups } from "../settings/state.ts";
import { LISTED } from "../transcripts/section.tsx";

/** Without the project's tree, on an epic, what concerns the whole project is left out. */
export function useStartSteps(tree: ProjectTree | undefined, owner: Owner, page: string): StartStep[] {
  const app = useApp();
  const { t, preferences } = app;
  const { providers } = preferences;
  const keys = useKeys();
  const states = setups.use();
  const only = onlyAgent(providers);
  const done = providers.every((agent) => {
    const check = states[agent]?.check;
    return check != null && isSetUp(check);
  });
  const { instances } = useSessions();
  const projectId = tree?.project.id ?? null;
  const fill = useFill(app, projectId);
  const filled = useQuery("imports.toUndo", { id: projectId ?? 0 }).data != null;
  // With no topic yet, their own list is under everything else.
  const latest = usePaged("transcripts.under", { owner, limit: LISTED }, 1).data?.items[0];
  const waiting = useQuery("transcripts.unprocessed", { owner }).data;
  const meeting = waiting && (waiting[0] ?? latest);
  const setup: StartStep = {
    ...{ id: "claude", title: t("cmd.setup"), done },
    onOpen: () => (only ? setupDialog.set({ ask: "install", agent: only }) : openSettings(app, "claude")),
  };
  return [
    ...(tree ? [setup] : []),
    ...(meeting
      ? [
          {
            ...{
              id: "transcript",
              title: t("onboarding.transcript", { title: meeting.title }),
              done: waiting?.length === 0,
            },
            ...{ hint: t("transcript.process_hint"), onOpen: () => app.go({ page: "transcript", id: meeting.id }) },
          },
        ]
      : []),
    ...(fill
      ? [
          {
            ...{ id: "fill", title: t("onboarding.fill"), done: filled },
            hint: t(fill.ready ? "onboarding.fill_tip" : "onboarding.fill_needs_setup", fill.agent),
            onOpen: () => void fill.run(),
          },
        ]
      : []),
    {
      ...{ id: "note", title: t("onboarding.capture"), hint: t("onboarding.triage"), keys: keys("capture") },
      ...{ done: (tree?.project.inbox ?? 0) > 0, onOpen: () => openCapture() },
    },
    {
      ...{ id: "start", title: t("tool.claude_start", named(defaultAgent(providers))), keys: keys("claude.start") },
      ...{ done: instances.some((one) => one.page === page), onOpen: () => void startSession(page) },
    },
  ];
}
