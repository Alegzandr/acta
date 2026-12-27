/** The window before there is a project (docs/design/screens.md 8.5): one thing to do, and what is missing for it. */
import type { Route } from "../../shared/route.ts";
import { useKeys } from "../commands/hints.ts";
import { useApp } from "../context.ts";
import { Button, FirstRun } from "../design/index.ts";
import { startImport } from "../exchange/state.ts";
import { type Places, usePlaces } from "../places.ts";
import { ReadyRows, ready, useReadyChecks, useReadyRows } from "../settings/ready.tsx";
import { firstRunShows } from "../settings/ready-model.ts";
import { startFromFolder } from "../start-folder.ts";
import { useNewRecords } from "../workbench/new-records.ts";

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
  const { newNamedProject } = useNewRecords();
  const rows = useReadyRows(true);
  useReadyChecks();
  const missing = firstRunShows(ready.use());
  return (
    <FirstRun
      keys={keys("go.project")}
      missing={
        missing && (
          <>
            <h2>{t("ready.title")}</h2>
            <p>{t("ready.hint")}</p>
            <ReadyRows rows={rows} />
          </>
        )
      }
      onChoose={() => void startFromFolder(app)}
      other={
        <>
          <Button variant="ghost" onClick={newNamedProject}>
            {t("firstrun.name")}
          </Button>
          <Button variant="ghost" onClick={() => void startImport()}>
            {t("keyloss.import")}
          </Button>
        </>
      }
      then={[
        { title: t("firstrun.step1") },
        { title: t("firstrun.step2"), keys: keys("capture") },
        { title: t("firstrun.step3"), keys: keys("claude.start") },
      ]}
    />
  );
}
