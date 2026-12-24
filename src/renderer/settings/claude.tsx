/** Settings, "Claude Code": Acta's setup in it, then how Acta starts and shows it (components-app.md 5). */
import { useState } from "react";
import { isSetUp, setupStatus } from "../../shared/claude-setup.ts";
import { act } from "../act.ts";
import { useApp } from "../context.ts";
import { Button, Checkbox, Setting, SettingsSection, Switch } from "../design/index.ts";
import { useSessions } from "../sessions.ts";
import { claudeSetup, setupDialog } from "./state.ts";

export function ClaudeSettings({ asUser }: { asUser: boolean }) {
  const app = useApp();
  const { t, info, preferences, setPreferences } = app;
  const { usage } = useSessions();
  return (
    <SettingsSection id="claude" title={t("settings.claude")}>
      <SetupRows />
      <Setting label={t("settings.auto_commit")} hint={t("settings.auto_commit.hint")}>
        <Checkbox checked={asUser} onChange={(on) => void act(app, "commits.setAsUserDefault", { on })}>
          {t("folders.commit.as_user")}
        </Checkbox>
      </Setting>
      <Setting label={t("settings.resume")}>
        <Switch
          label={t("settings.resume")}
          on={!preferences.newConversations}
          onChange={(on) => setPreferences({ newConversations: !on })}
        />
      </Setting>
      {/* Until a report has arrived, the row says why the bar is empty. */}
      <Setting label={t("settings.usage")} hint={usage ? undefined : t("usage.no_data.tip")}>
        <Switch
          label={t("settings.usage")}
          on={!preferences.hideUsage}
          onChange={(on) => setPreferences({ hideUsage: !on })}
        />
      </Setting>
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

const STEPS = ["files", "plugin", "rule"] as const;

function SetupRows() {
  const { t, toast } = useApp();
  const state = claudeSetup.use();
  const { check, busy, cli } = state;
  const status = setupStatus(state);
  // The checks are open while a step is missing; the reader's own choice wins.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [what, setWhat] = useState(false);
  const open = chosen ?? typeof status === "number";
  const done = check !== null && isSetUp(check);
  const words =
    typeof status === "number"
      ? t("settings.status.partial", { n: status })
      : t(status === "pending" ? "common.checking" : `settings.status.${status}`);
  return (
    <>
      <Setting check={done ? "done" : typeof status === "number" ? "missing" : "unknown"} label={words}>
        {status === "unknown" && (
          <Button variant="ghost" disabled={busy} onClick={() => void window.acta.claude.check()}>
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
        STEPS.map((step) => {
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
      <Setting label={t("settings.setup.hint")}>
        <Button
          variant={done ? "secondary" : "primary"}
          disabled={busy || status === "pending"}
          onClick={() => setupDialog.set("install")}
        >
          {t(done ? "settings.setup_again" : "settings.setup")}
        </Button>
      </Setting>
      <Setting
        label={t("settings.setup.what")}
        hint={
          what && (
            <>
              <p>{t("settings.setup.details")}</p>
              <p>{t("settings.plugin.hint")}</p>
            </>
          )
        }
      >
        <Button variant="ghost" aria-expanded={what} onClick={() => setWhat(!what)}>
          {t("common.details")}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => setupDialog.set("remove")}>
          {t("settings.setup_remove")}
        </Button>
      </Setting>
    </>
  );
}
