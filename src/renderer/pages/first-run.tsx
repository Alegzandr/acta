/** The window before there is a project (docs/design/screens.md 8.5): one thing to do, and what is missing for it. */
import type { Route } from "../../shared/route.ts";
import { act } from "../act.ts";
import { openCapture } from "../capture/open.ts";
import { useKeys } from "../commands/hints.ts";
import { useCommands } from "../commands/use-commands.ts";
import { type AppContext, useApp } from "../context.ts";
import { Button, FirstRun, Setting } from "../design/index.ts";
import { startImport } from "../exchange/state.ts";
import { addFolder } from "../folders/actions.ts";
import { type Places, usePlaces } from "../places.ts";
import { ReadyRows, ready, useReadyChecks, useReadyRows } from "../settings/ready.tsx";
import { firstRunShows } from "../settings/ready-model.ts";
import { created } from "../steps.ts";

export const isFirstRun = (route: Route | null, places: Places) =>
  route === null && places.known && places.trees.length === 0;

/** A tab with nowhere to go. */
export function NoPage() {
  const { route } = useApp();
  return isFirstRun(route, usePlaces()) ? <FirstRunPage /> : null;
}

function FirstRunPage() {
  const app = useApp();
  const { t } = app;
  const keys = useKeys();
  const rows = useReadyRows(true);
  useReadyChecks();
  const missing = firstRunShows(ready.use());
  const choose = () => void startFromFolder(app);
  // Its keys choose a project, and there is none to choose from.
  useCommands({ "go.project": { run: choose } });
  return (
    <FirstRun
      keys={keys("go.project")}
      before={
        missing && (
          <>
            <Setting label={t("ready.title")} hint={t("ready.hint")} />
            <ReadyRows rows={rows} />
          </>
        )
      }
      onChoose={choose}
      other={
        <Button variant="ghost" onClick={() => void startImport()}>
          {t("keyloss.import")}
        </Button>
      }
      then={[
        { title: t("firstrun.step1") },
        { title: t("firstrun.step2"), keys: keys("capture") },
        { title: t("firstrun.step3"), keys: keys("claude.start") },
      ]}
    />
  );
}

/** The project has the folder's name, works in it, and starts at its inbox. */
async function startFromFolder(app: AppContext): Promise<void> {
  const path = await window.acta.pickFolder();
  if (!path) return;
  const title = path.split(/[\\/]/).findLast(Boolean) ?? path;
  const made = await act(
    app,
    "records.createProject",
    { title },
    { change: (id) => created(null, { kind: "project", id }) },
  );
  if (!("ok" in made)) return;
  await addFolder(app, made.ok, { level: "project", id: made.ok }, path);
  app.go({ page: "inbox", id: made.ok });
  openCapture();
}
