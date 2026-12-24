/** Settings, "Network": how Acta reaches the internet, and whether it does (ADR 0019). */
import { Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  NETWORK_PLACES,
  type NetworkFailure,
  type NetworkRoute,
  PROXY_MODES,
  type ProxyPatch,
  type ProxySettings,
} from "../../shared/network.ts";
import { act } from "../act.ts";
import { type AppContext, useApp } from "../context.ts";
import { useQuery } from "../data.ts";
import { Button, IconButton, Segmented, Setting, SettingsSection } from "../design/index.ts";
import { useVaultDoor } from "../vault/provider.tsx";
import { openWithPassword } from "../vault/secrets.tsx";
import { useVault } from "../vault/state.ts";
import { KeptField } from "./kept-field.tsx";
import { checks, testNetwork } from "./state.ts";

type T = AppContext["t"];

/** `inSettings`: the proxy is set just above. Elsewhere, the sentence names where. */
export function failureText(t: T, failure: NetworkFailure, inSettings: boolean): string {
  const { why, ...args } = failure;
  if (why === "ntlm" && !inSettings) return t("net.err.ntlm_elsewhere", { settings: t("settings.network.link") });
  return t(`net.err.${why}`, args);
}

/** One sentence: where Acta's requests go now. */
export function routeText(t: T, { mode, address }: ProxySettings, { proxy, source }: NetworkRoute): string {
  if (mode === "manual" && !address) return t("settings.proxy.no_address");
  if (!proxy) return t("settings.proxy.direct");
  const from =
    source.from === "env"
      ? t("settings.proxy.from_env", { variable: source.variable })
      : t(`settings.proxy.from_${source.from}`);
  return t("settings.proxy.through", { proxy, source: from });
}

/** What applies is asked again after each change of the settings; a test of before says nothing any more. */
function useRoute(settings: ProxySettings): NetworkRoute | null {
  const [route, setRoute] = useState<NetworkRoute | null>(null);
  const { mode, address, bypass, username } = settings;
  const key = JSON.stringify([mode, address, bypass, username]);
  const last = useRef(key);
  useEffect(() => {
    let stale = false;
    if (last.current !== key) checks.set({});
    last.current = key;
    setRoute(null);
    void window.acta.network.route().then((now) => !stale && setRoute(now));
    return () => {
      stale = true;
    };
  }, [key]);
  return route;
}

export function NetworkSettings({ settings }: { settings: ProxySettings }) {
  const app = useApp();
  const { t, toast } = app;
  const route = useRoute(settings);
  const found = checks.use();
  const testing = Object.values(found).includes("running");
  return (
    <SettingsSection id="network" title={t("settings.network")}>
      <Setting label={t("settings.proxy")} hint={route && routeText(t, settings, route)}>
        <Segmented
          label={t("settings.proxy")}
          value={settings.mode}
          options={PROXY_MODES.map((value) => ({ value, label: t(`settings.proxy.${value}`) }))}
          onChange={(mode) => void act(app, "network.change", { mode })}
        />
      </Setting>
      {settings.mode === "manual" && <ManualProxy settings={settings} />}
      <Setting label={t("settings.network.test_label")} hint={t("settings.network.test_hint")}>
        <Button disabled={testing} onClick={testNetwork}>
          {t("settings.network.test")}
        </Button>
      </Setting>
      <div role="status">
        {NETWORK_PLACES.map(({ id, host }) => {
          const answer = found[id];
          if (answer === undefined) return null;
          const state = answer === "running" ? "unknown" : answer === null ? "done" : "missing";
          const said =
            answer === "running" ? t("common.checking") : answer === null ? t("net.ok") : failureText(t, answer, true);
          return (
            <Setting key={id} check={state} label={t(`net.target.${id}`)} hint={host}>
              <span className="a-setting-said">{said}</span>
            </Setting>
          );
        })}
      </div>
      {route && route.outside.length > 0 && (
        <>
          <Setting label={t("settings.network.outside")} hint={t("settings.network.outside_hint")} />
          {route.outside.map((line) => (
            <div key={line} className="a-setting-line">
              <code className="a-path">{line}</code>
              <IconButton
                icon={Copy}
                compact
                label={t("md.copy")}
                onClick={async () => {
                  await window.acta.copyText(line);
                  toast(t("common.copied"));
                }}
              />
            </div>
          ))}
        </>
      )}
    </SettingsSection>
  );
}

function ManualProxy({ settings }: { settings: ProxySettings }) {
  const app = useApp();
  const { t } = app;
  const save = async (patch: ProxyPatch) => {
    let wrong: string | null = null;
    const written = await act(app, "network.change", patch, {
      failed({ code }) {
        if (code !== "invalid") return t("error.save");
        wrong = t("settings.proxy.address_invalid");
        return null;
      },
    });
    return "ok" in written && !written.ok ? false : wrong;
  };
  return (
    <>
      <Setting label={t("settings.proxy.address")}>
        <KeptField
          label={t("settings.proxy.address")}
          value={settings.address ?? ""}
          placeholder="proxy.example.com:8080"
          save={(address) => save({ address })}
        />
      </Setting>
      <Setting label={t("settings.proxy.bypass")}>
        <KeptField
          label={t("settings.proxy.bypass")}
          value={settings.bypass.join(", ")}
          placeholder="localhost, *.example.com"
          save={(bypass) => save({ bypass })}
        />
      </Setting>
      <Setting label={t("settings.proxy.username")}>
        <KeptField
          label={t("settings.proxy.username")}
          value={settings.username ?? ""}
          save={(username) => save({ username })}
        />
      </Setting>
      <Password settings={settings} />
    </>
  );
}

/** Kept in the vault and typed there: this page never holds it. */
function Password({ settings: { address, entry } }: { settings: ProxySettings }) {
  const app = useApp();
  const { t, go } = app;
  const door = useVaultDoor();
  const { unlocked } = useVault();
  const vault = useQuery("vault.info", null).data;
  if (vault === undefined) return null;
  const label = t("settings.proxy.password");
  if (vault === null) {
    return (
      <Setting label={label} hint={t("settings.proxy.needs_vault")}>
        <Button onClick={() => door.ask("create")}>{t("cmd.vault_create")}</Button>
      </Setting>
    );
  }
  const kept = entry?.hasPassword ? entry : null;
  if (kept && !unlocked) {
    return (
      <Setting label={label} hint={t("settings.proxy.vault_locked")}>
        <Button onClick={() => door.unlock()}>{t("cmd.vault_unlock")}</Button>
      </Setting>
    );
  }
  const type = () =>
    door.unlock(async () => {
      const made = await act(app, "network.makeEntry", { title: t("settings.proxy.entry_title") });
      if (!("ok" in made)) return;
      openWithPassword(made.ok);
      go({ page: "vaultEntry", id: made.ok });
    });
  return (
    <Setting label={label} hint={kept && t("settings.proxy.in_vault", { entry: kept.title })}>
      <Button disabled={!address} onClick={type}>
        {t(kept ? "settings.proxy.change_password" : "settings.proxy.set_password")}
      </Button>
    </Setting>
  );
}
