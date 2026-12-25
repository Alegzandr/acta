/** A project made from a folder: it has the folder's name and works in it. */
import { act } from "./act.ts";
import { openCapture } from "./capture/open.ts";
import type { AppContext } from "./context.ts";
import { addFolder } from "./folders/actions.ts";
import { created } from "./steps.ts";

/** Null when no folder was chosen, or when the project could not be made. */
export async function projectFromFolder(app: AppContext): Promise<number | null> {
  const path = await window.acta.pickFolder();
  if (!path) return null;
  const title = path.split(/[\\/]/).findLast(Boolean) ?? path;
  const made = await act(
    app,
    "records.createProject",
    { title },
    { change: (id) => created(null, { kind: "project", id }) },
  );
  if (!("ok" in made)) return null;
  await addFolder(app, made.ok, { level: "project", id: made.ok }, path);
  return made.ok;
}

/** The first project starts at its inbox, ready for a note. */
export async function startFromFolder(app: AppContext): Promise<void> {
  const id = await projectFromFolder(app);
  if (id === null) return;
  app.go({ page: "inbox", id });
  openCapture();
}
