/** "Fill from this folder with" the agent that starts by default: `/acta:init` in the session of a project's page. */
import { shortId } from "../../core/model.ts";
import { useAskAgent } from "../ask-agent.ts";
import type { AppContext } from "../context.ts";
import { useQuery } from "../data.ts";

/** Null without a folder of the project's own to read. */
export function useFill(app: Pick<AppContext, "t" | "toast" | "preferences">, projectId: number | null) {
  const { ready, agent, ask } = useAskAgent(app, projectId === null ? null : shortId("project", projectId));
  const folders = useQuery("folders.of", { owner: { level: "project", id: projectId ?? 0 } }).data;
  if (projectId === null || !folders?.length) return null;
  return { ready, agent, run: () => ask("/acta:init", "onboarding.fill_busy") };
}
