import type { Route } from "../../shared/route.ts";
import { InboxPage } from "./inbox.tsx";
import { EpicPage, ProjectPage } from "./project.tsx";
import { SettingsPage } from "./settings.tsx";
import { TopicPage } from "./topic.tsx";

export function Page({ route }: { route: Route | null }) {
  switch (route?.page) {
    case "topic":
      return <TopicPage key={route.id} id={route.id} />;
    case "epic":
      return <EpicPage key={route.id} id={route.id} />;
    case "project":
      return <ProjectPage key={route.id} id={route.id} />;
    case "inbox":
      return <InboxPage key={route.id} id={route.id} />;
    case "settings":
      return <SettingsPage />;
    default:
      return null;
  }
}
