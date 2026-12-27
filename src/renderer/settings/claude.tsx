/** Settings, the agents that are on: Acta's setup in each, then how Acta starts and shows them (components-app.md 5, ADR 0023). */
import { Fragment, useState } from "react";
import { isSetUp, NOT_CHECKED, setupStatus } from "../../shared/agent-setup.ts";
import { named } from "../../shared/i18n/index.ts";
import {
  ABOUT,
  defaultAgent,
  isProvider,
  onlyAgent,
  PROVIDERS,
  type Provider,
  tellsUsage,
} from "../../shared/providers.ts";
import { busyTool, type ReadyRow, signedInBy } from "../../shared/ready.ts";
import { act } from "../act.ts";
import { useApp } from "../context.ts";
import { Button, Segmented, Setting, SettingsSection, Switch } from "../design/index.ts";
import { useSessions } from "../sessions.ts";
import { useMenu } from "../vault/use-menu.tsx";
import { ReadyRows, ready, useReadyChecks, useReadyRows } from "./ready.tsx";
import { hasPrimary } from "./ready-model.ts";
import { setupDialog, setups } from "./state.ts";

export function AgentSettings({ asUser }: { asUser: boolean }) {
  const app = useApp();
  const { t, info, preferences, setPreferences } = app;
  const { usage } = useSessions();
  const { checking, jobs } = ready.use();
  const rows = useReadyRows(false);
  useReadyChecks();
  const { providers } = preferences;
  const alone = onlyAgent(providers) !== null;
  const states = setups.use();
  // One primary button for the page: the first agent that is not set up has it.
  const toSetUp = providers.find((agent) => {
    const check = states[agent]?.check;
    return !check || !isSetUp(check);
  });
  const reports = providers.filter(tellsUsage);
  const silent = reports.find((agent) => !usage[agent]);
  return (
    <SettingsSection id="claude" title={t("settings.claude")}>
      {providers.length > 1 && (
        <Setting label={t("settings.default_agent")} hint={t("settings.default_agent.hint")}>
          <Segmented
            label={t("settings.default_agent")}
            value={defaultAgent(providers)}
            options={PROVIDERS.filter((agent) => providers.includes(agent)).map((value) => ({
              ...{ value, label: ABOUT[value].name },
            }))}
            onChange={(first) => setPreferences({ providers: [first, ...providers.filter((one) => one !== first)] })}
          />
        </Setting>
      )}
      <Setting label={t("ready.title")} hint={t("ready.hint")}>
        <Button
          variant="ghost"
          disabled={checking || busyTool({ jobs }) !== null}
          onClick={() => void window.acta.ready.check(false)}
        >
          {t("ready.check_again")}
        </Button>
      </Setting>
      {alone && <ReadyRows rows={rows} />}
      {providers.map((agent) => (
        <Fragment key={agent}>
          {!alone && (
            <>
              <AgentHead agent={agent} />
              <ReadyRows rows={rows.filter(({ row }) => ownerOf(row) === agent)} />
            </>
          )}
          <SetupRows agent={agent} quiet={hasPrimary(rows) || agent !== toSetUp} />
        </Fragment>
      ))}
      {!alone && <ReadyRows rows={rows.filter(({ row }) => ownerOf(row) === null)} />}
      <OtherAgents on={providers} />
      <Setting label={t("folders.commit.as_user")} hint={t("settings.auto_commit.hint")}>
        <Switch
          label={t("folders.commit.as_user")}
          on={asUser}
          onChange={(on) => void act(app, "commits.setAsUserDefault", { on })}
        />
      </Setting>
      {providers.includes("claude") && (
        <Setting label={t("settings.claude_update")} hint={t("settings.claude_update.hint")}>
          <Switch
            label={t("settings.claude_update")}
            on={!preferences.keepClaudeVersion}
            onChange={(on) => setPreferences({ keepClaudeVersion: !on })}
          />
        </Setting>
      )}
      <Setting label={t("settings.resume")}>
        <Switch
          label={t("settings.resume")}
          on={!preferences.newConversations}
          onChange={(on) => setPreferences({ newConversations: !on })}
        />
      </Setting>
      {/* Until a report has arrived, the row says why the bar is empty. */}
      {reports.length > 0 && (
        <Setting
          label={t("settings.usage")}
          hint={silent && t(silent === "codex" ? "usage.no_data.codex" : "usage.no_data.tip")}
        >
          <Switch
            label={t("settings.usage")}
            on={!preferences.hideUsage}
            onChange={(on) => setPreferences({ hideUsage: !on })}
          />
        </Setting>
      )}
      {info.platform === "win32" && (
        <Setting label={t("settings.flash_waiting")} hint={t("settings.flash_waiting.hint")}>
          <Switch
            label={t("settings.flash_waiting")}
            on={preferences.flashWaiting}
            onChange={(on) => setPreferences({ flashWaiting: on })}
          />
        </Setting>
      )}
    </SettingsSection>
  );
}

const ownerOf = (row: ReadyRow) => (isProvider(row) ? row : signedInBy(row));

/** Over the rows of each, when there are several. */
function AgentHead({ agent }: { agent: Provider }) {
  const { t } = useApp();
  const { name, account } = ABOUT[agent];
  return (
    <Setting label={name} hint={t("settings.agent_account", { account })} heading>
      <Button
        variant="ghost"
        aria-label={t("settings.agents.off", named(agent))}
        onClick={() => setupDialog.set({ ask: "off", agent })}
      >
        {t("settings.agent_off.confirm")}
      </Button>
    </Setting>
  );
}

/** What Acta can also work with, named only in the menu of the button. */
function OtherAgents({ on }: { on: Provider[] }) {
  const { t } = useApp();
  const [menu, openMenu] = useMenu();
  const others = PROVIDERS.filter((agent) => !on.includes(agent));
  if (others.length === 0) return null;
  const label = t("settings.agents.add");
  return (
    <Setting label={t("settings.agents")} hint={t("settings.agents.hint")}>
      <Button
        variant="ghost"
        aria-haspopup="menu"
        onClick={(e) =>
          openMenu(
            e.currentTarget,
            label,
            others.map((agent) => ({
              label: t("settings.agents.with", { ...named(agent), account: ABOUT[agent].account }),
              run: () => setupDialog.set({ ask: "add", agent }),
            })),
          )
        }
      >
        {label}
      </Button>
      {menu}
    </Setting>
  );
}

const STEPS = ["files", "plugin", "rule"] as const;

/** `quiet`: something else comes first. */
function SetupRows({ agent, quiet }: { agent: Provider; quiet: boolean }) {
  const { t, toast, preferences } = useApp();
  const state = setups.use()[agent] ?? NOT_CHECKED;
  const isClaude = agent === "claude";
  const about = { ...named(agent), program: ABOUT[agent].program };
  const alone = onlyAgent(preferences.providers) !== null;
  const { check, busy, cli } = state;
  const status = setupStatus(state);
  // The checks are open while a step is missing; the reader's own choice wins.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [what, setWhat] = useState(false);
  const open = chosen ?? (alone && typeof status === "number");
  const done = check !== null && isSetUp(check);
  const words =
    typeof status === "number"
      ? t(isClaude ? "settings.status.partial" : "settings.status.unfinished", { n: status })
      : t(status === "pending" ? "common.checking" : `settings.status.${status}`, about);
  return (
    <>
      <Setting check={done ? "done" : status === "pending" ? "unknown" : "missing"} label={words}>
        {status === "unknown" && (
          <Button variant="ghost" disabled={busy} onClick={() => void window.acta.agents.check()}>
            {t("common.try_again")}
          </Button>
        )}
        {status !== "pending" && (
          <Button variant="ghost" aria-expanded={open} onClick={() => setChosen(!open)}>
            {t("common.details")}
          </Button>
        )}
      </Setting>
      {open &&
        status !== "pending" &&
        STEPS.filter((step) => isClaude || step !== "rule").map((step) => {
          const found = check === null ? "unknown" : check[step] ? "done" : "missing";
          return (
            <Setting key={step} check={found} label={t(`settings.check.${step}`)}>
              {t(`settings.check.${found}`)}
            </Setting>
          );
        })}
      {open && cli && (
        <Setting label={t("settings.setup.cli")} hint={<span className="a-path">{cli}</span>}>
          <Button
            variant="ghost"
            onClick={async () => {
              await window.acta.copyText(cli);
              toast(t("common.copied"));
            }}
          >
            {t("folders.copy_path")}
          </Button>
        </Setting>
      )}
      <Setting label={t("settings.setup.hint", about)}>
        <Button
          variant={done || quiet ? "secondary" : "primary"}
          disabled={busy || !cli}
          onClick={() => setupDialog.set({ ask: "install", agent })}
        >
          {t(done ? "settings.setup_again" : "settings.setup", about)}
        </Button>
      </Setting>
      {agent === "codex" && done && (
        <Setting label={t("settings.trust_hooks")} hint={t("settings.trust_hooks.hint", about)} />
      )}
      <Setting
        label={t("settings.setup.what")}
        below={
          what && (
            <>
              <p>{t(isClaude ? "settings.setup.details" : "settings.setup.details.other", about)}</p>
              {isClaude && <p>{t("settings.plugin.hint")}</p>}
            </>
          )
        }
      >
        <Button variant="ghost" aria-expanded={what} onClick={() => setWhat(!what)}>
          {t("common.details")}
        </Button>
        <Button variant="ghost" disabled={busy || !cli} onClick={() => setupDialog.set({ ask: "remove", agent })}>
          {t("settings.setup_remove", about)}
        </Button>
      </Setting>
    </>
  );
}
