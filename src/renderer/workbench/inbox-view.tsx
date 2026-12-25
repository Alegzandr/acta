/** The inbox out of the page area: it follows the project worked on. */
import { NoProject } from "../no-project.tsx";
import { InboxPage } from "../pages/inbox.tsx";
import { useActiveProject } from "../places.ts";
import { ViewFrame } from "./frame.tsx";

export function InboxView() {
  const project = useActiveProject();
  return (
    <ViewFrame view="inbox">{project === null ? <NoProject /> : <InboxPage key={project} id={project} />}</ViewFrame>
  );
}
