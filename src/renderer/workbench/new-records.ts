/** New topics, epics and projects from anywhere: named in the field of the palette, then opened. */

import { FolderOpen } from "lucide-react";
import { act } from "../act.ts";
import { useApp } from "../context.ts";
import { pick } from "../pick.tsx";
import { useActiveProject, usePlaces } from "../places.ts";
import { createTopic } from "../record/actions.ts";
import { projectFromFolder } from "../start-folder.ts";
import { created } from "../steps.ts";

const asTyped = (query: string) => query;

export function useNewRecords() {
  const app = useApp();
  const { t, go, route } = app;
  const places = usePlaces();
  const projectId = useActiveProject();
  /** The epic of the page: a topic made there is one of its own. */
  const epicId =
    route?.page === "epic" || route?.page === "topic"
      ? (places.get({ level: route.page, id: route.id })?.place.epicId ?? null)
      : null;

  const createTopicHere = async (title: string) => {
    if (projectId === null) return newProject();
    const id = await createTopic(app, { projectId, epicId, title });
    if (id !== null) go({ page: "topic", id });
  };
  /** In that very place, wherever the page is. */
  const newTopicIn = (place: { projectId: number; epicId: number | null }) =>
    ask(
      t("cmd.new_topic"),
      (title) => void createTopic(app, { ...place, title }).then((id) => id !== null && go({ page: "topic", id })),
    );
  const createEpic = async (title: string) => {
    if (projectId === null) return;
    const made = await act(
      app,
      "records.createEpic",
      { projectId, title },
      {
        change: (id) => created(projectId, { kind: "epic", id }),
      },
    );
    if ("ok" in made) go({ page: "epic", id: made.ok });
  };
  const createProject = async (title: string) => {
    const made = await act(
      app,
      "records.createProject",
      { title },
      {
        change: (id) => created(null, { kind: "project", id }),
      },
    );
    if ("ok" in made) go({ page: "project", id: made.ok });
  };
  const ask = (label: string, run: (title: string) => void) =>
    pick({ label, placeholder: t("table.title"), rows: [], create: { label: asTyped, run } });
  /** From its folder, or by its name alone. */
  const newProject = () =>
    pick({
      label: t("cmd.new_project"),
      placeholder: t("project.new.placeholder"),
      // Gone once a name is typed: "Code" is a name, not a search for "Choose a folder".
      rows: (query) => (query.trim() ? [] : [{ id: "folder", title: t("firstrun.choose"), icon: FolderOpen }]),
      onPick: () => void projectFromFolder(app).then((id) => id !== null && go({ page: "project", id })),
      create: { label: asTyped, run: (title) => void createProject(title) },
    });
  return {
    hasProject: projectId !== null,
    createTopicHere,
    newTopic: () =>
      projectId === null ? newProject() : ask(t("cmd.new_topic"), (title) => void createTopicHere(title)),
    newTopicIn,
    newEpic: () => ask(t("cmd.new_epic"), (title) => void createEpic(title)),
    newProject,
  };
}
