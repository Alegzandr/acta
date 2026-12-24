/** The inbox out of the page area: it follows the project worked on. */
import { useApp } from "../context.ts";
import { PageState } from "../design/index.ts";
import { InboxPage } from "../pages/inbox.tsx";
import { useActiveProject } from "../places.ts";
import { ViewFrame } from "./frame.tsx";

export function InboxView() {
  const { t } = useApp();
  const project = useActiveProject();
  return (
    <ViewFrame view="inbox">
      {project === null ? <PageState title={t("tree.empty")} /> : <InboxPage key={project} id={project} />}
    </ViewFrame>
  );
}
