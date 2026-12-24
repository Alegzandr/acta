/** The knowledge out of the page area: it follows the project worked on. */
import { useApp } from "../context.ts";
import { PageState } from "../design/index.ts";
import { KnowledgePage } from "../pages/knowledge.tsx";
import { useActiveProject } from "../places.ts";
import { ViewFrame } from "./frame.tsx";

export function KnowledgeView() {
  const { t } = useApp();
  const project = useActiveProject();
  return (
    <ViewFrame view="knowledge">
      {project === null ? (
        <PageState title={t("tree.empty")} />
      ) : (
        <KnowledgePage key={project} owner={{ level: "project", id: project }} />
      )}
    </ViewFrame>
  );
}
