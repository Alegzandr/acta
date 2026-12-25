/** The knowledge out of the page area: it follows the project worked on. */
import { NoProject } from "../no-project.tsx";
import { KnowledgePage } from "../pages/knowledge.tsx";
import { useActiveProject } from "../places.ts";
import { ViewFrame } from "./frame.tsx";

export function KnowledgeView() {
  const project = useActiveProject();
  return (
    <ViewFrame view="knowledge">
      {project === null ? <NoProject /> : <KnowledgePage key={project} owner={{ level: "project", id: project }} />}
    </ViewFrame>
  );
}
