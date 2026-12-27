/** The window before there is a project (docs/design/screens.md 8.5): one thing to do, and what is missing for it. */
import { useEffect } from "react";
import { ABOUT, onlyAgent, PROVIDERS, type Provider } from "../../shared/providers.ts";
import type { Route } from "../../shared/route.ts";
import { useKeys } from "../commands/hints.ts";
import { useApp } from "../context.ts";
import { Button, FirstRun, Segmented, Setting } from "../design/index.ts";
import { startImport } from "../exchange/state.ts";
import { type Places, usePlaces } from "../places.ts";
import { ReadyRows, ready, useReadyChecks, useReadyRows } from "../settings/ready.tsx";
import { firstRunShows } from "../settings/ready-model.ts";
import { setups } from "../settings/state.ts";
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
  const { t, preferences } = app;
  const keys = useKeys();
  const { newNamedProject } = useNewRecords();
  const rows = useReadyRows(true);
  useReadyChecks();
  const only = onlyAgent(preferences.providers);
  setups.use();
  const agent = only && !holdsActa(only) ? only : null;
  const missing = firstRunShows(ready.use());
  return (
    <FirstRun
      keys={keys("go.project")}
      agent={agent && <AgentChoice agent={agent} />}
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

/** Set up already, before a reset say: Settings changes it then, and says what is taken out. */
function holdsActa(agent: Provider): boolean {
  const check = setups.get()[agent]?.check;
  return !!check && (check.plugin || check.rule);
}

/** The one place that names them all (ADR 0023): any of the three will do, and Acta asks before it is set up for one. */
function AgentChoice({ agent }: { agent: Provider }) {
  const { t, setPreferences } = useApp();
  const label = t("firstrun.agent");
  // The one at launch comes later, and the choice waits for it.
  useEffect(() => void window.acta.agents.check(), []);
  async function choose(next: Provider) {
    if (next === agent) return;
    if (!setups.get()[agent]?.checked) await window.acta.agents.check();
    if (!holdsActa(agent)) setPreferences({ providers: [next] });
  }
  return (
    <Setting label={label} hint={t("firstrun.agent.hint")}>
      <Segmented
        label={label}
        value={agent}
        options={PROVIDERS.map((value) => ({ value, label: ABOUT[value].name }))}
        onChange={(next) => void choose(next)}
      />
    </Setting>
  );
}
