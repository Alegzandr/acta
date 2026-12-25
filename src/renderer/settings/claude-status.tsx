/** Claude Code in the status bar: the sessions that run, else what is missing before one can (layout.md 4.6). */
import { Bot, Circle, CircleCheck, CircleDashed, CircleSlash } from "lucide-react";
import { claudeStatus } from "../../shared/claude-setup.ts";
import { longTime } from "../../shared/i18n/time.ts";
import { readiness } from "../../shared/ready.ts";
import { stateCounts } from "../../shared/sessions.ts";
import { useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { StatusItem } from "../design/index.ts";
import { addFolder } from "../folders/actions.ts";
import { useActiveProject } from "../places.ts";
import { useSessions } from "../sessions.ts";
import { focusView } from "../workbench/focus.ts";
import { ready } from "./ready.tsx";
import { claudeSetup, openSettings } from "./state.ts";

export function ClaudeStatus() {
  const { t } = useApp();
  const { live } = useSessions();
  const projectId = useActiveProject();
  const [first, ...others] = stateCounts(t, live);
  if (!first) return projectId === null ? <SetupStatus /> : <ProjectStatus projectId={projectId} />;
  const waiting = live.some(({ state }) => state === "waiting");
  const working = live.some(({ state }) => state === "working");
  return (
    <StatusItem
      icon={Bot}
      gives="words"
      tone={waiting ? "warning" : working ? "accent" : undefined}
      tooltip={[first, ...others].join(", ")}
      onClick={() => focusView("sessions")}
    >
      {t("statusbar.sessions", { list: first })}
    </StatusItem>
  );
}

function ProjectStatus({ projectId }: { projectId: number }) {
  const { t, preferences } = useApp();
  const folders = useQuery("folders.all", null).data;
  const wrote = useQuery("records.lastClaudeWrite", { id: projectId }).data;
  const last =
    wrote && t("statusbar.last_wrote", { when: longTime(preferences.language, wrote.at), topic: wrote.title });
  const hasFolder = folders ? folders.some((folder) => folder.projectId === projectId) : null;
  return <SetupStatus project={{ id: projectId, hasFolder }} last={last ?? undefined} />;
}

const ICONS = { not_set_up: CircleDashed, no_folder: Circle, ready: CircleCheck };

function SetupStatus({ project, last }: { project?: { id: number; hasFolder: boolean | null }; last?: string }) {
  const app = useApp();
  const { t } = app;
  const { check, checked } = claudeSetup.use();
  const tools = readiness(ready.use());
  if (tools === "missing" || tools === "signed_out") {
    return (
      <StatusItem
        icon={tools === "missing" ? CircleSlash : CircleDashed}
        gives="words"
        onClick={() => openSettings(app, "claude")}
      >
        {t(`status.claude.${tools}`)}
      </StatusItem>
    );
  }
  // Nothing is claimed before the first check, nor when it could not be made: Settings says so.
  if (!checked || !check) return null;
  const status = claudeStatus(check, project?.hasFolder ?? null);
  const run = async () => {
    if (status !== "no_folder" || !project) return openSettings(app, "claude");
    const path = await window.acta.pickFolder();
    if (path) await addFolder(app, project.id, { level: "project", id: project.id }, path);
  };
  return (
    <StatusItem
      icon={ICONS[status]}
      gives="words"
      tooltip={status === "ready" ? last : undefined}
      onClick={() => void run()}
    >
      {t(`statusbar.${status}`)}
    </StatusItem>
  );
}
